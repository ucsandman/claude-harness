'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isMutatingShell } = require('../fable-delegate-guard.cjs');

test('read-only searches and null output do not look like shell writes', () => {
  assert.equal(isMutatingShell("rg -g 'rm-guard.cjs' deny engine/hooks"), false);
  if (process.platform === 'win32') assert.equal(isMutatingShell('git status 2>$null'), false);
  assert.equal(isMutatingShell('node -e "console.log([1].map(x=>x))"'), false);
  assert.equal(isMutatingShell('node -e "console.log([1].map(x=>x))" > src/output.txt'), true);
  assert.equal(isMutatingShell('node -e "items.map(x=>fs.writeFileSync(x, data))"'), true);
  assert.equal(isMutatingShell('rm src/example.js'), true);
  assert.equal(isMutatingShell('echo text > src/example.js'), true);
});

test('git guard records one sanitized lesson and still denies when recording fails', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-block-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, '.codex', 'feedback.md');
  fs.mkdirSync(path.dirname(file));
  const run = (command, turn_id) => {
    const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'git-tree-guard.cjs')], {
      env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8',
      input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', turn_id, tool_input: { command } }),
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout && JSON.parse(result.stdout).hookSpecificOutput.permissionDecision;
  };
  const restore = 'git restore --worktree -- private-filename.ts';
  assert.equal(run('git diff --name-only', 't1'), '');
  assert.equal(run(restore), 'deny');
  assert.equal(fs.existsSync(file), false);
  assert.equal(run(restore, 't2'), 'deny');
  assert.equal(run(restore, 't3'), 'deny');
  const notes = fs.readFileSync(file, 'utf8');
  assert.equal(notes.match(/codex-feedback:git-restore/g).length, 1);
  assert.doesNotMatch(notes, /private-filename/);
  fs.writeFileSync(file, 'x'.repeat(65537));
  assert.equal(run('git stash push', 't4'), 'deny');
  assert.equal(fs.statSync(file).size, 65537);
});
