'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

test('clean install, real cross-client denial, startup and repeat sync in an isolated home', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-sync-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const at = (...p) => path.join(home, ...p);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: at('.claude'),
    HERMES_HOME: at('.hermes'), GROK_HOME: at('.grok'), OPENCLAW_STATE_DIR: at('.openclaw'),
    OPENCLAW_CONFIG_PATH: at('.openclaw/openclaw.json') };
  const run = (script, args = [], payload = {}) => spawnSync(process.execPath,
    [path.resolve(__dirname, '..', script), ...args],
    { env, cwd: home, input: JSON.stringify(payload), encoding: 'utf8' });
  const sync = (...args) => run('../sync/feedback.cjs', args);
  const read = name => fs.readFileSync(at(name), 'utf8');
  const setup = (name, body) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), body);
  };
  setup('.claude/settings.json', '{"hooks":{"SessionStart":[{"hooks":[{"command":"existing"}]}]}}');
  setup('.grok/AGENTS.md', '# Original instructions');
  setup('.hermes/SOUL.md', 'Original persona');
  setup('.openclaw/openclaw.json', JSON.stringify({ agents: { defaults: { workspace: at('workspace') } } }));
  setup('workspace/AGENTS.md', 'Original workspace');
  setup('.codex/feedback.md', 'Private note');
  assert.equal(sync('--check').status, 1);
  assert.equal(fs.existsSync(at('.agnostic/feedback.md')), false);
  const first = sync();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(read('.agnostic/feedback.md'), '');
  assert.match(sync().stdout, /0 updated/);
  assert.equal(sync('--check').status, 0);
  const hooks = JSON.parse(read('.claude/settings.json')).hooks.SessionStart;
  assert.equal(hooks.length, 2);
  assert.match(hooks[0].hooks[0].command, /feedback-start\.cjs/);
  assert.equal(hooks[1].hooks[0].command, 'existing');
  for (const file of ['.grok/AGENTS.md', '.hermes/SOUL.md', 'workspace/AGENTS.md']) {
    assert.match(read(file), /MUST read.*\.agnostic\/feedback\.md/);
    assert.match(read(file), /Original/);
  }
  assert.match(read('.grok/rules/00-agnostic-feedback.md'), /MUST read/);
  assert.equal(JSON.parse(read('.grok/hooks/agnostic-feedback.json')).hooks.PermissionDenied.length, 1);
  run('feedback-denied.cjs', [], { hookEventName: 'PostToolUseFailure' });
  assert.equal(read('.agnostic/feedback.md'), '');
  run('feedback-denied.cjs', [], { hookEventName: 'PermissionDenied', toolInput: 'do not copy' });
  const denied = run('git-tree-guard.cjs', [], { session_id: 'claude-example', tool_name: 'Bash',
    tool_input: { command: 'git restore --worktree -- private.ts' } });
  assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, 'deny');
  for (const hook of ['feedback-start.cjs', 'codex-memory-inject.cjs']) {
    const context = JSON.parse(run(hook).stdout).hookSpecificOutput.additionalContext;
    assert.match(context, /git-restore/);
    assert.match(context, /generic-denial/);
    assert.doesNotMatch(context, /do not copy|private\.ts|Private note/);
  }
  assert.equal(read('.codex/feedback.md'), 'Private note');
});
