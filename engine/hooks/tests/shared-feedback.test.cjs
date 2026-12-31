'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const shared = require('../lib/feedback.cjs');
const codex = require('../lib/codex-feedback.cjs');

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-feedback-'));
  fs.mkdirSync(path.join(dir, '.codex'));
  const original = os.homedir;
  os.homedir = () => dir;
  t.after(() => { os.homedir = original; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
function run(dir, script, args = []) {
  const env = { ...process.env, HOME: dir, USERPROFILE: dir };
  delete env.SUPERMEMORY_API_KEY;
  return spawnSync(process.execPath, [path.join(__dirname, '..', script), ...args],
    { env, input: '{}', encoding: 'utf8' });
}

test('initialization is explicit, idempotent, and never copies private notes', t => {
  const dir = home(t);
  const privateFile = path.join(dir, '.codex', 'feedback.md');
  const file = path.join(dir, '.agnostic', 'feedback.md');
  fs.writeFileSync(privateFile, 'private note', { mode: 0o600 });
  assert.equal(shared.ensureFeedback({ check: true }), false);
  assert.equal(fs.existsSync(path.dirname(file)), false);
  assert.equal(shared.ensureFeedback(), true);
  assert.equal(shared.ensureFeedback(), true);
  assert.equal(shared.ensureFeedback({ check: true }), true);
  assert.equal(fs.readFileSync(file, 'utf8'), '');
  for (const key of ['agent-model', 'capability', 'generic-denial', 'fable-shell', 'batch']) {
    assert.equal(shared.record(key), true);
    assert.equal(codex.record(key), true);
  }
  assert.equal(shared.record('raw private command'), false);
  const text = shared.readFeedback();
  assert.equal((text.match(/<!-- codex-feedback:/g) || []).length, 5);
  assert.doesNotMatch(text, /private note|raw private command/);
  assert.equal(fs.readFileSync(privateFile, 'utf8'), 'private note');
  assert.equal(codex.readFeedback(), text);
});

test('CLI check is read-only and startup hooks read the shared store first', t => {
  const dir = home(t);
  fs.writeFileSync(path.join(dir, '.codex', 'feedback.md'), 'private note');
  assert.equal(run(dir, 'lib/feedback.cjs', ['--init', '--check']).status, 1);
  assert.equal(fs.existsSync(path.join(dir, '.agnostic')), false);
  assert.equal(run(dir, 'lib/feedback.cjs', ['--init']).status, 0);
  assert.equal(run(dir, 'lib/feedback.cjs', ['--init', '--check']).status, 0);
  assert.equal(shared.record('batch'), true);
  for (const script of ['feedback-start.cjs', 'codex-memory-inject.cjs']) {
    const result = run(dir, script);
    assert.equal(result.status, 0, result.stderr);
    const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
    assert.match(context, /batch-guard/);
    assert.match(context, /~\/.agnostic\/feedback\.md/);
    assert.doesNotMatch(context, /private note/);
    if (script === 'codex-memory-inject.cjs') assert.ok(context.indexOf('batch-guard') < context.indexOf('# Shared memory'));
  }
});

test('unsafe shared files fail closed and never fall back to private notes', t => {
  const dir = home(t);
  fs.writeFileSync(path.join(dir, '.codex', 'feedback.md'), 'private note');
  assert.equal(shared.ensureFeedback(), true);
  const file = path.join(dir, '.agnostic', 'feedback.md');
  fs.writeFileSync(file, 'x'.repeat(65537));
  assert.equal(shared.ensureFeedback(), false);
  assert.equal(shared.record('batch'), false);
  assert.equal(codex.readFeedback(), '');
  assert.equal(codex.record('batch'), false);
  fs.unlinkSync(file);
  const target = path.join(dir, 'target');
  fs.writeFileSync(target, 'unchanged');
  try { fs.symlinkSync(target, file); }
  catch (err) { if (err.code === 'EPERM') return t.skip('symlink privilege unavailable'); throw err; }
  assert.equal(shared.ensureFeedback(), false);
  assert.equal(codex.readFeedback(), '');
  assert.equal(fs.readFileSync(target, 'utf8'), 'unchanged');
});
