'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const hooks = path.join(__dirname, '..');
function fixture(t, initialized = true) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-denials-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, '.codex'));
  if (initialized) {
    fs.mkdirSync(path.join(home, '.agnostic'));
    fs.writeFileSync(path.join(home, '.agnostic', 'feedback.md'), 'Manual note\n', { mode: 0o600 });
  }
  return home;
}
function run(home, hook, payload) {
  const result = spawnSync(process.execPath, [path.join(hooks, hook)], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    input: JSON.stringify(payload), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.permissionDecision : '';
}
function read(home) { return fs.readFileSync(path.join(home, '.agnostic', 'feedback.md'), 'utf8'); }
const event = (extra, command = 'git restore --worktree -- private-name.ts') => ({
  tool_name: 'Bash', tool_input: { command }, ...extra,
});

test('denials from normalized client sessions record one reviewed lesson, never payload text', t => {
  const home = fixture(t);
  for (const client of ['claude', 'cursor', 'gemini', 'agy', 'other-client']) {
    assert.equal(run(home, 'git-tree-guard.cjs', event({ session_id: client })), 'deny');
  }
  assert.equal(run(home, 'git-tree-guard.cjs', event({ client: 'cursor' })), 'deny');
  const text = read(home);
  assert.equal((text.match(/codex-feedback:git-restore/g) || []).length, 1);
  assert.doesNotMatch(text, /private-name|other-client/);
});

test('allows, anonymous calls, probes and missing stores never create lessons', t => {
  const home = fixture(t);
  assert.equal(run(home, 'git-tree-guard.cjs', event({ session_id: 'real' }, 'git status')), '');
  assert.equal(run(home, 'git-tree-guard.cjs', event({})), 'deny');
  assert.equal(run(home, 'git-tree-guard.cjs', event({ session_id: 'probe-test', client: 'cursor' })), 'deny');
  assert.equal(read(home), 'Manual note\n');
  const absent = fixture(t, false);
  assert.equal(run(absent, 'git-tree-guard.cjs', event({ session_id: 'claude-session' })), 'deny');
  assert.equal(fs.existsSync(path.join(absent, '.agnostic')), false);
  assert.equal(fs.existsSync(path.join(absent, '.codex', 'feedback.md')), false);
});

test('agent model denials are recorded without changing the denial', t => {
  const home = fixture(t);
  assert.equal(run(home, 'agent-model-guard.cjs', { session_id: 'claude-session', tool_name: 'Agent', tool_input: {} }), 'deny');
  assert.match(read(home), /codex-feedback:agent-model/);
});

test('capability guard records an enforced denial', t => {
  const home = fixture(t);
  const payload = { session_id: 'claude-session', agent_id: 'child', subagent_config: { model: 'haiku' }, tool_name: 'Agent', tool_input: { model: 'sonnet' } };
  assert.equal(run(home, 'capability-graph-guard.cjs', payload), 'deny');
  assert.match(read(home), /codex-feedback:capability/);
});

test('dedupe ignores only feedback lines and preserves custom imported guards', t => {
  const home = fixture(t);
  const target = path.join(hooks, '..', 'harness', 'targets', 'codex.cjs');
  const text = fs.readFileSync(target, 'utf8');
  const body = text.slice(text.indexOf('function sameGuard('), text.indexOf('\nfunction importedDuplicate', text.indexOf('function sameGuard(')));
  const sameGuard = vm.runInNewContext(`(${body})`, { readText: file => fs.readFileSync(file, 'utf8') });
  const copy = path.join(home, 'copy.cjs');
  const live = path.join(home, 'live.cjs');
  const original = "function deny() {\n  denyIt();\n}\n";
  const oldLine = "  try { if (input.turn_id) require('./lib/codex-feedback.cjs').record('git-stash'); } catch {}\n";
  const newLine = "  try { require('./lib/guard-feedback.cjs').recordFor(input, 'git-stash'); } catch {}\n";
  fs.writeFileSync(copy, original.replace('  denyIt();', oldLine + '  denyIt();'));
  fs.writeFileSync(live, original.replace('  denyIt();', newLine + '  denyIt();'));
  assert.equal(sameGuard(copy, live), true);
  fs.writeFileSync(copy, original.replace('denyIt();', 'customDeny();'));
  assert.equal(sameGuard(copy, live), false);
  fs.writeFileSync(copy, original.replace('  denyIt();', "  try { require('./lib/guard-feedback.cjs').recordFor(input, custom()); } catch {}\n  denyIt();"));
  assert.equal(sameGuard(copy, live), false);
});
