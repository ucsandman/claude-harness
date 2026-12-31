'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const feedback = require('../lib/codex-feedback.cjs');

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-feedback-test-'));
  fs.mkdirSync(path.join(dir, '.codex'));
  const original = os.homedir;
  os.homedir = () => dir;
  t.after(() => { os.homedir = original; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

test('records every known lesson once while preserving manual content', t => {
  const dir = home(t);
  const file = path.join(dir, '.codex', 'feedback.md');
  fs.writeFileSync(file, 'Manual note', { mode: 0o600 });
  const keys = ['git-restore', 'git-discard', 'git-stash', 'delegate-shell', 'delegate-patch',
    'delegate-agent', 'slow-command', 'batch', 'deletion', 'secret', 'scope', 'gate',
    'process-kill', 'dev-server', 'slopsquat', 'security-tier', 'dashclaw', 'budget', 'repeat'];
  for (const key of keys) assert.equal(feedback.record(key), true, key);
  const saved = fs.readFileSync(file, 'utf8');
  assert.match(saved, /^Manual note/);
  assert.equal((saved.match(/<!-- codex-feedback:/g) || []).length, keys.length);
  assert.equal(feedback.record('batch'), true);
  assert.equal(feedback.record('unknown raw payload'), false);
  assert.equal(feedback.record('__proto__'), false);
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
  assert.match(feedback.readFeedback(), /batch-guard/);
});

test('refuses unsafe files and limits startup content', t => {
  const dir = home(t);
  const file = path.join(dir, '.codex', 'feedback.md');
  fs.writeFileSync(file, 'x'.repeat(7000), { mode: 0o600 });
  assert.match(feedback.readFeedback(), /Feedback truncated/);
  fs.writeFileSync(file, 'x'.repeat(65537));
  assert.equal(feedback.readFeedback(), '');
  assert.equal(feedback.record('batch'), false);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.equal(feedback.record('batch'), false);
  assert.equal(feedback.readFeedback(), '');
});

test('refuses symlinked feedback files', t => {
  const dir = home(t);
  const target = path.join(dir, 'target');
  fs.writeFileSync(target, 'unchanged');
  try { fs.symlinkSync(target, path.join(dir, '.codex', 'feedback.md')); }
  catch (err) { if (err.code === 'EPERM') return t.skip('symlink privilege unavailable'); throw err; }
  assert.equal(feedback.record('batch'), false);
  assert.equal(feedback.readFeedback(), '');
  assert.equal(fs.readFileSync(target, 'utf8'), 'unchanged');
});

test('refuses hard-linked files and symlinked feedback directories', t => {
  const dir = home(t);
  const target = path.join(dir, 'target');
  const codex = path.join(dir, '.codex');
  const file = path.join(codex, 'feedback.md');
  fs.writeFileSync(target, 'unchanged', { mode: 0o600 });
  fs.linkSync(target, file);
  assert.equal(feedback.record('batch'), false);
  assert.equal(feedback.readFeedback(), '');
  fs.unlinkSync(file);
  fs.rmdirSync(codex);
  try { fs.symlinkSync(dir, codex, 'junction'); }
  catch (err) { if (err.code === 'EPERM') return t.skip('symlink privilege unavailable'); throw err; }
  assert.equal(feedback.record('batch'), false);
  assert.equal(feedback.readFeedback(), '');
  assert.equal(fs.readFileSync(target, 'utf8'), 'unchanged');
});

test('SessionStart includes feedback before other memory', t => {
  const dir = home(t);
  assert.equal(feedback.record('batch'), true);
  const env = { ...process.env, HOME: dir, USERPROFILE: dir };
  delete env.SUPERMEMORY_API_KEY;
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'codex-memory-inject.cjs')],
    { input: '{}', encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  assert.ok(context.indexOf('batch-guard') >= 0);
  assert.ok(context.indexOf('batch-guard') < context.indexOf('# Shared memory'));
});
