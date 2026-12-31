'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// Hook payloads are never recorded; only these reviewed lessons are used.
const lessons = new Map(Object.entries({
  'agent-model': 'agent-model-guard blocked a delegation. Check the permitted model and specify it explicitly.',
  capability: 'capability-graph-guard blocked delegation. Check the permitted model routing before retrying.',
  'generic-denial': 'A guard blocked an operation. Inspect the stated reason and change the approach before retrying.',
  'fable-shell': 'fable-delegate-guard flagged shell implementation. Check the assigned scope and use the permitted workflow.',
  'git-restore': 'git-tree-guard blocked a worktree restore. Inspect the diff, leave generated files alone and stage only intended paths. Run checks separately from cleanup.',
  'git-discard': 'git-tree-guard blocked discarding changes. Compare with git show or use a scratch copy. Get approval before overwriting work.',
  'git-stash': 'git-tree-guard blocked a stash in shared work. Check the baseline in an isolated copy so other edits stay in place.',
  'delegate-shell': 'codex-delegate-guard blocked shell implementation. Delegate eligible work with a scoped brief.',
  'delegate-patch': 'codex-delegate-guard blocked a patch. Delegate eligible work with ownership and verification.',
  'delegate-agent': 'codex-delegate-guard blocked delegation. Check the permitted role and provide a scoped task.',
  'slow-command': 'slow-command-guard blocked a broad search. Narrow it to the relevant project or directory.',
  batch: 'batch-guard blocked repeated individual reads. Group independent checks into one tool call.',
  deletion: 'rm-guard blocked deletion. Inspect the target and obtain required approval first.',
  scope: 'scope-lock blocked work outside the assigned scope. Coordinate ownership before touching shared work.',
  gate: 'gate-freeze blocked an operation at an approval gate. Resolve the stated gate before proceeding.',
  'process-kill': 'process-kill-guard blocked a name-based stop. Track the PID at launch and stop only your own process.',
  'dev-server': 'dev-server-guard blocked a server launch. Use a foreground timeout or track the PID and clean up after verification.',
  slopsquat: 'slopsquat-guard blocked a dependency operation. Verify package identity and use an established dependency.',
  'security-tier': 'security-tier-check blocked a sensitive change. Follow the required review and authorization path.',
  dashclaw: 'dashclaw-guard blocked an action. Resolve the governance decision before attempting the action.',
  budget: 'subagent-budget-guard blocked delegation. Specify task scope and verify delegation is justified.',
  repeat: 'Repeated tool failure. Inspect the previous result and change the approach before retrying.',
  'background-test': 'slow-command-guard blocked a background test. Run finite tests in the foreground with a timeout.',
}));
lessons.set('secret', 'secret-guard blocked a sensitive operation. Check presence by name. Never print credentials or dump the environment.');

const MAX_FILE_BYTES = 65536;
const MAX_CONTEXT_CHARS = 6000;

function directory(name = '.agnostic') {
  const dir = path.join(os.homedir(), name);
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe feedback directory');
  return dir;
}

function openFeedback(create, name = '.agnostic') {
  const file = path.join(directory(name), 'feedback.md');
  let before;
  try { before = fs.lstatSync(file); } catch (err) {
    if (err.code !== 'ENOENT' || !create) throw err;
  }
  if (before && (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 ||
      before.size > MAX_FILE_BYTES || (process.platform !== 'win32' && (before.mode & 0o022)))) {
    throw new Error('Unsafe feedback file');
  }
  const flags = create
    ? (before ? fs.constants.O_RDWR | fs.constants.O_APPEND : fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_APPEND)
    : fs.constants.O_RDONLY;
  const fd = fs.openSync(file, flags | (fs.constants.O_NOFOLLOW || 0), 0o600);
  try {
    const after = fs.fstatSync(fd);
    if (!after.isFile() || after.nlink !== 1 || after.size > MAX_FILE_BYTES ||
        (process.platform !== 'win32' && (after.mode & 0o022)) ||
        (before && (before.ino !== after.ino || before.dev !== after.dev))) throw new Error('Unsafe feedback file');
    return fd;
  } catch (err) { fs.closeSync(fd); throw err; }
}

function record(key, name = '.agnostic') {
  if (typeof key !== 'string' || !lessons.has(key)) return false;
  let fd;
  try {
    fd = openFeedback(true, name);
    const current = fs.readFileSync(fd, 'utf8');
    const marker = `<!-- codex-feedback:${key} -->`;
    if (current.includes(marker)) return true;
    const entry = `${current && !current.endsWith('\n') ? '\n' : ''}\n${marker}\n- ${lessons.get(key)}\n`;
    if (Buffer.byteLength(current) + Buffer.byteLength(entry) > MAX_FILE_BYTES) return false;
    fs.writeSync(fd, entry);
    return true;
  } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function readFeedback(name = '.agnostic') {
  let fd;
  try {
    fd = openFeedback(false, name);
    const text = fs.readFileSync(fd, 'utf8').trim();
    return text.length > MAX_CONTEXT_CHARS ? text.slice(0, MAX_CONTEXT_CHARS) + '\n[Feedback truncated.]' : text;
  } catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function ensureFeedback(options = {}) {
  let fd;
  try {
    const dir = path.join(os.homedir(), '.agnostic');
    if (!options.check) {
      try { fs.mkdirSync(dir, { mode: 0o700 }); }
      catch (err) { if (err.code !== 'EEXIST') throw err; }
    }
    fd = openFeedback(!options.check);
    return true;
  } catch { return false; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

module.exports = { record, readFeedback, ensureFeedback };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.includes('--init') || args.some(arg => arg !== '--init' && arg !== '--check')) {
    process.stderr.write('Usage: node feedback.cjs --init [--check]\n');
    process.exitCode = 2;
  } else if (!ensureFeedback({ check: args.includes('--check') })) {
    process.stderr.write('Shared feedback is unavailable or unsafe.\n');
    process.exitCode = 1;
  }
}

