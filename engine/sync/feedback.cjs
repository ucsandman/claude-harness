#!/usr/bin/env node
'use strict';
// Startup surfaces that aren't owned by the normal rules-file renderer.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ensureFeedback } = require('../hooks/lib/feedback.cjs');

const rules = fs.readFileSync(path.join(__dirname, '../../core/rules/global-rules.md'), 'utf8');
const instruction = rules.match(/^You MUST read `~\/\.agnostic\/feedback\.md`[^\r\n]+/m)[0];
const start = '<!-- agnostic:feedback -->';
const end = '<!-- /agnostic:feedback -->';
const block = [start, instruction, end].join('\n');
const command = name => 'node "' + path.resolve(__dirname, '../hooks', name).replace(/\\/g, '/') + '"';

function syncFeedback({ check = false } = {}) {
  const home = os.homedir();
  if (!ensureFeedback({ check })) throw new Error('Shared feedback missing or unsafe');
  const results = [];
  function update(file, render) {
    let stat;
    try { stat = fs.lstatSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Unsafe ' + path.basename(file));
    const old = stat ? fs.readFileSync(file, 'utf8') : '';
    const next = render(old);
    if (old !== next && !check) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (stat) {
        const backups = path.join(home, '.agnostic', 'backups');
        fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(backups, Date.now() + '-' + results.length + '-' + path.basename(file)),
          old, { flag: 'wx', mode: 0o600 });
      }
      fs.writeFileSync(file, next, { flag: stat ? 'w' : 'wx', mode: 0o600 });
    }
    results.push({ file, changed: old !== next });
  }
  const claude = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  if (fs.existsSync(claude)) update(path.join(claude, 'settings.json'), old => {
    const cfg = old ? JSON.parse(old) : {};
    cfg.hooks ??= {};
    const groups = cfg.hooks.SessionStart ??= [];
    const cmd = command('feedback-start.cjs');
    const existing = groups.filter(g => !g.matcher).flatMap(g => g.hooks || []).find(h => h.command === cmd);
    if (existing) {
      if (existing.timeout !== 5) return old;
      existing.timeout = 10;
    } else groups.unshift({ hooks: [{ type: 'command', command: cmd, timeout: 10 }] });
    return JSON.stringify(cfg, null, 2) + '\n';
  });

  // Cursor's main rules file can have hand-authored frontmatter. Leave it alone.
  const cursor = path.join(home, '.cursor', 'rules');
  if (fs.existsSync(cursor)) update(path.join(cursor, '00-agnostic-feedback.mdc'), old => {
    if (!old) return '---\nalwaysApply: true\n---\n\n' + block + '\n';
    if (!old.includes(start)) throw new Error('Preserving unmanaged Cursor feedback rule');
    return managed(old);
  });
  const grok = process.env.GROK_HOME || path.join(home, '.grok');
  if (fs.existsSync(grok)) {
    // grok-dev and Grok Build use different global instruction surfaces.
    update(path.join(grok, 'AGENTS.md'), managed);
    update(path.join(grok, 'rules', '00-agnostic-feedback.md'), managed);
    update(path.join(grok, 'hooks', 'agnostic-feedback.json'), old => {
      const cfg = old ? JSON.parse(old) : {};
      cfg.hooks ??= {};
      const groups = cfg.hooks.PermissionDenied ??= [];
      const cmd = command('feedback-denied.cjs');
      if (groups.some(g => !g.matcher && g.hooks?.some(h => h.command === cmd))) return old;
      groups.push({ hooks: [{ type: 'command', command: cmd, timeout: 5 }] });
      return JSON.stringify(cfg, null, 2) + '\n';
    });
  }
  const hermes = process.env.HERMES_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'hermes') : path.join(home, '.hermes'));
  const soul = path.join(hermes, 'SOUL.md');
  if (fs.existsSync(soul)) update(soul, managed);
  const profile = process.env.OPENCLAW_PROFILE || 'default';
  const state = process.env.OPENCLAW_STATE_DIR || path.join(home, profile === 'default' ? '.openclaw' : '.openclaw-' + profile);
  const config = process.env.OPENCLAW_CONFIG_PATH || path.join(state, 'openclaw.json');
  if (fs.existsSync(config)) {
    // Only follow explicit workspace fields. Unsupported config syntax must not
    // leak the configuration into an exception or prevent the other clients syncing.
    let agents;
    try { agents = JSON.parse(fs.readFileSync(config, 'utf8')).agents || {}; }
    catch { console.warn('Skipping OpenClaw workspace discovery: expected JSON'); return results; }
    const base = agents.defaults?.workspace;
    const workspaces = [base || path.join(state, 'workspace')];
    for (const agent of agents.list || []) {
      if (agent.workspace) workspaces.push(agent.workspace);
      else if (/^[\w-]+$/.test(agent.id) && agent.id !== 'main')
        workspaces.push(base ? path.join(base, agent.id) : path.join(state, 'workspace-' + agent.id));
    }
    const seen = new Set();
    for (const workspace of workspaces) {
      const dir = workspace.replace(/^~(?=[/\\])/, () => home);
      if (!path.isAbsolute(dir) || !fs.existsSync(dir)) continue;
      const file = path.join(fs.realpathSync(dir), 'AGENTS.md');
      const rel = path.relative(fs.realpathSync(home), file);
      if (path.isAbsolute(rel) || rel.startsWith('..') || seen.has(file) || !fs.existsSync(file)) continue;
      seen.add(file);
      update(file, managed);
    }
  }
  return results;
}

function managed(old) {
  if (!old.includes(start) && !old.includes(end)) return block + '\n\n' + old;
  if (old.split(start).length !== 2 || old.split(end).length !== 2 || old.indexOf(end) < old.indexOf(start))
    throw new Error('Invalid feedback block, preserving file');
  return old.slice(0, old.indexOf(start)) + block + old.slice(old.indexOf(end) + end.length);
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  try {
    const results = syncFeedback({ check });
    const changed = results.filter(r => r.changed).length;
    console.log(`feedback: store ready, ${results.length} surfaces checked, ${changed} ${check ? 'stale' : 'updated'}`);
    if (check && changed) process.exitCode = 1;
  } catch (err) {
    console.error('feedback:', err instanceof SyntaxError ? 'Invalid client JSON, preserving file' : err.message);
    process.exitCode = 1;
  }
}
module.exports = { syncFeedback };
