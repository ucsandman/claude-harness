#!/usr/bin/env node
/**
 * engine/tests/run-all.cjs — Comprehensive Test Runner for Agnostic AI Harness.
 *
 * HERMETIC BY DESIGN:
 *   - Never asserts real machine state (candidate counts, skill counts, "am I
 *     in sync with my own home directory") — those numbers differ on every
 *     clone and every day. Assertions here check SHAPE (types, structure) or
 *     behavior against fixtures this file creates itself.
 *   - Any engine function that writes to real storage/ or ~ (home) files is
 *     wrapped so the suite leaves those files byte-for-byte as it found them,
 *     even if a test throws. Nothing here mutates the developer's real
 *     candidates.jsonl, skills/definitions/, or DashClaw config.
 *   - Must pass with exit 0 on a clean clone with an empty storage/.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const STORAGE = path.join(ROOT, 'storage');

console.log('=== Running Agnostic AI Test Suite ===\n');
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  \u2713 ${name}`);
    passed++;
  } catch (err) {
    console.error(`  \u2717 ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

// ── Hermetic helpers ─────────────────────────────────────────────────────────
// Snapshot real files a function under test may write to, then restore them
// exactly (including "did not exist before") once the test is done, whether
// it passed or threw. This is what keeps calls into the real engine modules
// (which hardcode paths under storage/ or ~) from leaving lasting mutations.

function snapshotFile(filePath) {
  const existed = fs.existsSync(filePath);
  const original = existed ? fs.readFileSync(filePath) : null;
  return function restore() {
    if (existed) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, original);
    } else if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  };
}

async function withRealFilesRestored(filePaths, fn) {
  const restores = filePaths.map(snapshotFile);
  try {
    return await fn();
  } finally {
    for (const restore of restores) restore();
  }
}

async function withEnvCleared(keys, fn) {
  const saved = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Runs fn with console.log captured, returning the lines it printed. Used both
// to assert a module prints nothing and to keep engine chatter out of the report.
function captureLog(fn) {
  const lines = [];
  const real = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    fn();
  } finally {
    console.log = real;
  }
  return lines;
}

async function run() {
  // 1. Test Sync Engine (pure: compileTarget/loadSource only read repo-committed SSOT files)
  const { compileTarget, loadSource } = require('../sync/sync.cjs');
  await test('Sync: loads source rules and compiles target output', () => {
    const source = loadSource();
    assert(source.rules.includes('Non-Negotiables'), 'Rules should include Non-Negotiables');
    const target = { name: 'Test Target', preamble: '# Test Header\n', dialect: 'generic' };
    const compiled = compileTarget(target, source);
    assert(compiled.startsWith('# Test Header'), 'Compiled output should start with preamble');
    assert(compiled.includes('Simplicity first'), 'Compiled output should include core rules');
  });

  // 2. Test Universal Hook Adapter Across All Dialects (pure)
  const { normalizePayload, formatDenial, formatApproval, detectClient } = require('../hooks/universal-adapter.cjs');
  await test('Hooks: normalizes Claude payload', () => {
    const payload = {
      event: 'pre_tool',
      tool_name: 'bash',
      tool_input: { command: 'git status' }
    };
    const normalized = normalizePayload(payload);
    assert.strictEqual(normalized.client, 'claude');
    assert.strictEqual(normalized.command, 'git status');
    assert.strictEqual(normalized.isShell, true);
  });

  await test('Hooks: normalizes Antigravity (agy) payload', () => {
    const payload = {
      eventName: 'PreInvocation',
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'npm test' }
      }
    };
    const normalized = normalizePayload(payload);
    assert.strictEqual(normalized.client, 'agy');
    assert.strictEqual(normalized.command, 'npm test');
    assert.strictEqual(normalized.isShell, true);
  });

  await test('Hooks: normalizes Cursor & Windsurf & Cline payloads', () => {
    const cursorPayload = {
      cursorTool: true,
      name: 'execute_command',
      arguments: { command: 'pytest' }
    };
    const cursorNorm = normalizePayload(cursorPayload);
    assert.strictEqual(cursorNorm.client, 'cursor');
    assert.strictEqual(cursorNorm.command, 'pytest');
    assert.strictEqual(cursorNorm.isShell, true);

    const windsurfPayload = {
      cascadeTool: true,
      name: 'run_command',
      arguments: { CommandLine: 'cargo build' }
    };
    const windsurfNorm = normalizePayload(windsurfPayload);
    assert.strictEqual(windsurfNorm.client, 'windsurf');
    assert.strictEqual(windsurfNorm.command, 'cargo build');

    const clinePayload = {
      cline_action: true,
      tool: 'execute_command',
      parameters: { command: 'go test ./...' }
    };
    const clineNorm = normalizePayload(clinePayload);
    assert.strictEqual(clineNorm.client, 'cline');
    assert.strictEqual(clineNorm.command, 'go test ./...');
  });

  await test('Hooks: normalizes OpenHands, Goose, and Continue payloads', () => {
    const ohPayload = {
      source: 'openhands',
      action: 'run',
      args: { command: 'make test' }
    };
    const ohNorm = normalizePayload(ohPayload);
    assert.strictEqual(ohNorm.client, 'openhands');
    assert.strictEqual(ohNorm.command, 'make test');

    const goosePayload = {
      goose_extension: true,
      tool_call: 'shell',
      arguments: { command: 'ruff check' }
    };
    const gooseNorm = normalizePayload(goosePayload);
    assert.strictEqual(gooseNorm.client, 'goose');
    assert.strictEqual(gooseNorm.command, 'ruff check');

    const continuePayload = {
      slashCommand: true,
      name: 'exec',
      arguments: { command: 'node server.js' }
    };
    const contNorm = normalizePayload(continuePayload);
    assert.strictEqual(contNorm.client, 'continue');
    assert.strictEqual(contNorm.command, 'node server.js');
  });

  await test('Hooks: denial formatting per client dialect', () => {
    const agyDenial = formatDenial('agy', 'Access denied');
    assert.strictEqual(agyDenial.decision, 'deny');

    const claudeDenial = formatDenial('claude', 'Access denied');
    assert.strictEqual(claudeDenial.permissionDecision, 'deny');

    const cursorDenial = formatDenial('cursor', 'Blocked file');
    assert.strictEqual(cursorDenial.isError, true);
    assert.strictEqual(cursorDenial.allowed, false);

    const ohDenial = formatDenial('openhands', 'Security policy violation');
    assert.strictEqual(ohDenial.status, 'rejected');

    const gooseDenial = formatDenial('goose', 'Sensitive path');
    assert.strictEqual(gooseDenial.block, true);
  });

  // 3. Test Secret Guard (pure: mockConfig passed explicitly, no real config file touched)
  const { checkSecrets } = require('../hooks/secret-path-guard.cjs');
  await test('Security: blocks access to .secrets.env', () => {
    const mockConfig = {
      guards: {
        secretScan: {
          enabled: true,
          blockedFiles: ['**/.secrets.env'],
          sensitivePatterns: ['sk_live_[0-9a-zA-Z]{24,}']
        }
      }
    };

    const blockedRes = checkSecrets({ targetFile: '/workspace/.secrets.env' }, mockConfig);
    assert.strictEqual(blockedRes.blocked, true, 'Should block .secrets.env');

    const safeRes = checkSecrets({ targetFile: 'C:/Projects/agnostic-ai/README.md' }, mockConfig);
    assert.strictEqual(safeRes.blocked, false, 'Should allow safe files');
  });

  // 4. Test Distill Ladder Fingerprinting (pure). Deliberately NOT calling
  // runDistillation() here: it writes storage/candidates.jsonl,
  // distill-PROPOSAL.md, distill-digest.json, storage/prune-report.json, AND
  // migrates promoted items into dynamically-named core/examples/<hash>.json
  // files whose names can't be known ahead of time to back up — there is no
  // way to call it without leaving real, unpredictable production writes.
  const { hashFingerprint } = require('../distill/distill.cjs');
  await test('Distill: fingerprints candidate text deterministically', () => {
    const a = hashFingerprint('Always validate user input at the API boundary.');
    const b = hashFingerprint('  ALWAYS validate user input at the api boundary!!  ');
    assert.strictEqual(a, b, 'Fingerprint should normalize case/punctuation/whitespace');
    assert.strictEqual(typeof a, 'string');
    assert.strictEqual(a.length, 16, 'Fingerprint should be a 16-char hex slice');

    const c = hashFingerprint('A completely different observation.');
    assert.notStrictEqual(a, c, 'Different text should fingerprint differently');
  });

  // 4b. runDistillation must survive legacy / partial records: a candidate with no
  // sightingDays and a corrections line with no `correction` field. Hermetic:
  // AGNOSTIC_STORAGE and AGNOSTIC_EXAMPLES_DIR point at a tmp dir, and the distill
  // modules are re-required so they resolve their paths against it.
  await test('Distill: legacy/partial records do not crash runDistillation', () => {
    const tmpDir = makeTmpDir('agnostic-distill-fixture-');
    const saved = { storage: process.env.AGNOSTIC_STORAGE, examples: process.env.AGNOSTIC_EXAMPLES_DIR };
    const distillModules = ['../distill/distill.cjs', '../distill/prune.cjs', '../harvest/harvest.cjs'];
    process.env.AGNOSTIC_STORAGE = tmpDir;
    process.env.AGNOSTIC_EXAMPLES_DIR = path.join(tmpDir, 'examples');
    fs.writeFileSync(
      path.join(tmpDir, 'candidates.jsonl'),
      JSON.stringify({ id: 'legacy01', text: 'legacy candidate with no sightingDays', tier: 0 }) + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'corrections.jsonl'),
      JSON.stringify({ ts: '2026-08-20', note: 'a log line carrying no correction' }) + '\n' +
        JSON.stringify({ ts: '2026-08-20', correction: 'a real correction worth keeping' }) + '\n',
      'utf8'
    );
    try {
      for (const m of distillModules) delete require.cache[require.resolve(m)];
      const { runDistillation, hashFingerprint, approveCandidate } = require('../distill/distill.cjs');
      const { meetsRuleGate } = require('../distill/ladder.cjs');
      const correction = 'a real correction worth keeping';
      const repeat = 'distinct observational evidence across three days';
      const undated = 'legacy correction with no source date';
      const invalid = 'correction carrying invalid source dates';
      const tombstone = 'deleted correction remains deleted';
      const legacyPolluted = 'legacy correction falsely counted three maintenance days';
      const legacyFact = 'legacy fact falsely counted three maintenance days';
      const orphan = 'legacy observation with no remaining original source';
      const approved = 'already approved historical rule must remain approved';
      const legacyDays = ['2026-08-23', '2026-08-24', '2026-08-25'];
      const legacyRows = [
        { text: legacyPolluted, tier: 2 },
        { text: legacyFact, tier: 1 },
        { text: orphan, tier: 1, source: 'harness-corrections' },
        { text: approved, tier: 2, promoted: true }
      ].map(row => ({ ...row, id: hashFingerprint(row.text), sightingDays: legacyDays }));
      fs.appendFileSync(path.join(tmpDir, 'candidates.jsonl'), legacyRows.map(r => JSON.stringify(r)).join('\n') + '\n');
      // The existing direct-approval route must also fail closed before any rescan.
      assert.strictEqual(approveCandidate(hashFingerprint(legacyPolluted)).reason, 'illegal_transition');
      const events = [
        { ts: '2026-08-20', correction },
        { timestamp: '2026-08-20T12:34:56.789Z', correction },
        { timestamp: '2026-08-20T23:01:02-04:00', correction: repeat },
        { ts: '2026-08-21', correction: repeat },
        { ts: '2026-08-22T00:00:00Z', correction: repeat },
        { correction: undated },
        { ts: '2026-02-30', correction: invalid },
        { ts: '2026-08-20junk', correction: invalid },
        { ts: 'not a date', correction: invalid },
        { ts: '2026-08-20', correction: tombstone },
        { ts: '2026-08-20', correction: legacyPolluted },
        { ts: '2026-08-20', correction: legacyFact }
      ];
      fs.appendFileSync(path.join(tmpDir, 'corrections.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
      fs.writeFileSync(path.join(tmpDir, 'deleted-candidates.json'), JSON.stringify([hashFingerprint(tombstone)]));
      const legacyHeading = 'Legacy undated error';
      const invalidHeading = '2026-02-30 - invalid documented error date';
      const errorsMd = fs.readFileSync(path.join(ROOT, 'docs', 'ERRORS.md'), 'utf8') +
        '\n### ' + legacyHeading + '\n### ' + invalidHeading + '\n';
      let digest;
      for (const day of ['2026-08-23', '2026-08-24', '2026-08-25']) {
        digest = runDistillation({ now: new Date(day + 'T00:00:00Z'), errorsMd });
      }
      const sighting = text => digest.allCandidates.find(c => c.id === hashFingerprint(text));
      assert.deepStrictEqual(sighting(correction).sightingDays, ['2026-08-20']);
      assert.strictEqual(meetsRuleGate(sighting(correction)), false);
      assert.deepStrictEqual(sighting(repeat).sightingDays, ['2026-08-20', '2026-08-21', '2026-08-22']);
      assert.strictEqual(meetsRuleGate(sighting(repeat)), true);
      for (const title of [undated, invalid, legacyHeading, invalidHeading]) {
        assert.deepStrictEqual(sighting(title).sightingDays, [], title);
        assert.strictEqual(meetsRuleGate(sighting(title)), false);
      }
      assert(!sighting(tombstone));
      assert(legacyDays.every(day => sighting(legacyPolluted).sightingDays.includes(day)), 'preserve historical tally');
      assert.deepStrictEqual(sighting(legacyPolluted).verifiedEvidenceDays.distillCorrections, ['2026-08-20']);
      assert.strictEqual(meetsRuleGate(sighting(legacyPolluted)), false);
      assert.strictEqual(meetsRuleGate(sighting(legacyFact)), false);
      assert.strictEqual(sighting(legacyFact).tier, 1);
      assert(!digest.candidateRules.some(c => c.id === hashFingerprint(legacyFact)));
      assert(!digest.examplesMigrated.some(e => e.item.id === hashFingerprint(legacyFact)));
      assert.strictEqual(meetsRuleGate(sighting(orphan)), false);
      assert.strictEqual(approveCandidate(hashFingerprint(legacyPolluted)).reason, 'illegal_transition');
      assert(digest.refusedItems.some(r => r.item.id === hashFingerprint(legacyPolluted)));
      assert.strictEqual(sighting(approved).promoted, true);
      assert.deepStrictEqual(sighting(approved).sightingDays, legacyDays);
      assert.strictEqual(meetsRuleGate({ sightingDays: ['2026-08-20', '2026-02-30', 'bogus'] }), false);
      const actualHeading = /^## (2026-12-29 .+)$/m.exec(errorsMd)[1];
      assert.deepStrictEqual(sighting(actualHeading).sightingDays, ['2026-12-29']);
      const repeatId = hashFingerprint(repeat);
      const rulesPath = path.join(tmpDir, 'rules.md');
      const ruleContents = '# Rules\n\n## Learned Rules (Self-Promoted via Distillation Ladder)\n\n- **L1 (2026-08-20) — existing approved claim**\n';
      fs.writeFileSync(rulesPath, ruleContents);
      const harvest = require('../harvest/harvest.cjs');
      assert.strictEqual(meetsRuleGate(harvest.updateCandidate(repeatId, { text: repeat.toUpperCase() })), true, 'equivalent normalized text remains eligible');
      const edited = harvest.updateCandidate(repeatId, { text: 'an unrelated claim with inherited valid dates' });
      assert.strictEqual(meetsRuleGate(edited), false);
      assert.strictEqual(approveCandidate(repeatId, rulesPath).reason, 'illegal_transition');
      digest = runDistillation({ now: new Date('2026-08-26T00:00:00Z'), errorsMd });
      assert.strictEqual(meetsRuleGate(sighting(repeat)), false, 're-harvest must not credit old evidence to edited text');
      assert.strictEqual(approveCandidate(repeatId, rulesPath).reason, 'illegal_transition');
      assert.strictEqual(fs.readFileSync(rulesPath, 'utf8'), ruleContents);
      assert.strictEqual(sighting(approved).promoted, true);
      assert(digest.allCandidates.some(c => c.id === 'legacy01'), 'legacy candidate must survive the run');
      assert(digest.allCandidates.every(c => Array.isArray(c.sightingDays)), 'every stored candidate needs a sightingDays array');
      assert(digest.allCandidates.every(c => typeof c.text === 'string'), 'no textless candidate may be stored');
      assert(
        digest.allCandidates.some(c => c.text === 'a real correction worth keeping'),
        'the well-formed correction must still be harvested'
      );
    } finally {
      if (saved.storage === undefined) delete process.env.AGNOSTIC_STORAGE;
      else process.env.AGNOSTIC_STORAGE = saved.storage;
      if (saved.examples === undefined) delete process.env.AGNOSTIC_EXAMPLES_DIR;
      else process.env.AGNOSTIC_EXAMPLES_DIR = saved.examples;
      for (const m of distillModules) delete require.cache[require.resolve(m)];
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 5. Tool modules must be importable: requiring one may not bind a port, print, or
  // run a search, or no test can ever exercise the functions inside it. recall.cjs is the
  // institutional-memory search (memory stores, repo DECISIONS/ERRORS, archives); its
  // sources are machine-local, so only the contract is tested here.
  await test('Tools: recall requires cleanly, with no side effects', () => {
    const mod = '../../tools/recall/recall.cjs';
    delete require.cache[require.resolve(mod)];
    let recall;
    const printed = captureLog(() => {
      recall = require(mod);
    });
    assert.deepStrictEqual(printed, [], `requiring a tool module must print nothing, got ${JSON.stringify(printed)}`);
    for (const fn of ['scanMemory', 'scanDocs', 'scanArchive', 'parseArgs']) assert.strictEqual(typeof recall[fn], 'function', `recall must export ${fn}`);
    const opts = recall.parseArgs(['budget', 'guard', '--any']);
    assert(opts && typeof opts === 'object', 'parseArgs returns an options object');
  });

  // 6. Test Multi-Rule Merger Across Polyglot Formats (pure, given mock files)
  const { mergeRuleFiles } = require('../ingest/merge.cjs');
  await test('Merge: ingests and unifies CLAUDE.md, AGENTS.md, .cursorrules, and CONVENTIONS.md', () => {
    const mockFiles = [
      { name: 'CLAUDE.md', content: '## Core Rules\n\n- Rule A\n\n## Learned Rules\n\n- **L1 (2026-08-10)**: First lesson' },
      { name: 'AGENTS.md', content: '## Core Rules\n\n- Rule A\n- Rule B\n\n## Learned Rules\n\n- **L2 (2026-08-12)**: Second lesson' },
      { name: '.cursor/rules/global-rules.mdc', content: '---\ndescription: "Cursor rules"\n---\n\n## Core Rules\n\n- Rule C' },
      { name: 'CONVENTIONS.md', content: '## Core Rules\n\n- Rule D' }
    ];
    const merged = mergeRuleFiles(mockFiles);
    assert(merged.includes('Rule A'), 'Merged should contain Rule A');
    assert(merged.includes('Rule B'), 'Merged should contain Rule B');
    assert(merged.includes('Rule C'), 'Merged should contain Rule C');
    assert(merged.includes('Rule D'), 'Merged should contain Rule D');
    assert(merged.includes('L1 (2026-08-10)'), 'Merged should contain L1');
    assert(merged.includes('L2 (2026-08-12)'), 'Merged should contain L2');
  });

  await test('Merge: keeps the preamble above the first heading and nested bullet indentation', () => {
    const merged = mergeRuleFiles([
      { name: 'CLAUDE.md', content: '# Project Rules\n\nRead docs/ARCH.md before editing.\n\n## Core Rules\n\n- Rule A\n  - Rule A.1 nested\n' },
      { name: 'AGENTS.md', content: '# Project Rules\n\nRun the linter before every commit.\n\n## Core Rules\n\n- Rule B\n' }
    ]);
    assert(merged.includes('Read docs/ARCH.md before editing.'), `first file's preamble must survive: ${merged}`);
    assert(merged.includes('Run the linter before every commit.'), `distinct preamble lines from later files must survive: ${merged}`);
    assert(/\n\s+- Rule A\.1 nested/.test(merged), `nested bullet indentation must survive: ${JSON.stringify(merged)}`);
  });

  // 7. Test Parity Engine — tracked-target shape from the repo SSOT config, plus a
  // fixture in-sync/drifted round-trip through the real compileTarget/loadSource
  // pipeline. No real home-directory rules files are read or compared here.
  await test('Parity: tracks every registry target and detects in-sync vs. drifted fixtures', () => {
    const targetsConfig = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'core', 'templates', 'targets.json'), 'utf8')
    );
    const targets = targetsConfig.targets || [];
    // The count is not a literal: it is whatever the registry holds, and the
    // loader the port engine uses must return every one of them.
    const loaded = require('../harness/capture.cjs').loadRegistry(os.homedir());
    assert.strictEqual(targets.length, loaded.length, `loadRegistry dropped targets: ${loaded.length} of ${targets.length}`);
    assert(targets.length >= 16, `Should track at least 16 targets, found ${targets.length}`);
    for (const t of targets) {
      assert.strictEqual(typeof t.id, 'string', 'Each target needs a string id');
      assert.strictEqual(typeof t.name, 'string', 'Each target needs a string name');
      assert.strictEqual(typeof t.dialect, 'string', 'Each target needs a string dialect');
    }

    // Fixture round-trip: compile once, write it out, confirm it reads back in-sync;
    // then drift the file and confirm the same equality check now reports drift.
    const source = loadSource();
    const fixtureTarget = { id: 'fixture-target', name: 'Fixture Target', preamble: '# Fixture\n', dialect: 'generic' };
    const compiled = compileTarget(fixtureTarget, source);

    // Badge version is single-sourced: compiled rules carry package.json's version,
    // never a stale literal or an unsubstituted placeholder. (Bit 2026-08-21: badge sat at v1.2.0 two releases late.)
    const pkgVersion = require('../../package.json').version;
    assert(compiled.includes(`[Agnostic Harness v${pkgVersion} | DashClaw Governed]`), `Badge should read v${pkgVersion}`);
    assert(!compiled.includes('{{VERSION}}'), 'Compiled rules must not leak the {{VERSION}} placeholder');

    const tmpDir = makeTmpDir('agnostic-parity-fixture-');
    try {
      const fixtureFile = path.join(tmpDir, 'fixture-rules.md');

      fs.writeFileSync(fixtureFile, compiled, 'utf8');
      const inSyncExisting = fs.readFileSync(fixtureFile, 'utf8');
      assert.strictEqual(inSyncExisting === compiled, true, 'Freshly written fixture should report in-sync');

      fs.writeFileSync(fixtureFile, compiled + '\nSTALE DRIFT LINE\n', 'utf8');
      const driftedExisting = fs.readFileSync(fixtureFile, 'utf8');
      assert.strictEqual(driftedExisting === compiled, false, 'Manually drifted fixture should report out-of-sync');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 8. Test DashClaw Auto-Discovery (read-only paths only — never calls
  // autoConfigureDashClaw(), which writes storage/dashclaw-config.json and can
  // attempt a real network probe).
  const { discoverDashClawSources, getStoredDashClawConfig } = require('../hooks/dashclaw-setup.cjs');
  await test('DashClaw Setup: discovery and stored-config readers are well-shaped', () => {
    const sources = discoverDashClawSources();
    assert(Array.isArray(sources), 'Should return sources array');

    const stored = getStoredDashClawConfig();
    assert(stored === null || typeof stored === 'object', 'Stored config should be null or an object');
  });

  // 9. Test DashClaw Guard & Risk Scoring — every real config source
  // getDashClawConfig()/discoverDashClawSources() can find (repo-local
  // .dashclaw-local/state.json, ~/.dashclaw/config.json, ~/.dashclaw/instance.json,
  // storage/dashclaw-config.json) plus the DashClaw env vars are neutralized for
  // the duration, byte-for-byte restored after. This is not just "hermetic" —
  // without it, handleGuard() below resolves a real stored DashClaw API key and
  // fires an actual network request carrying it on every test run.
  const { calculateLocalRisk, handleGuard, getDashClawConfig } = require('../hooks/dashclaw-guard.cjs');
  const DASHCLAW_REAL_FILES = [
    path.join(STORAGE, 'dashclaw-config.json'),
    path.join(ROOT, '.dashclaw-local', 'state.json'),
    path.join(os.homedir(), '.dashclaw', 'config.json'),
    path.join(os.homedir(), '.dashclaw', 'instance.json')
  ];
  await test('DashClaw Guard: calculates risk score for destructive actions', async () => {
    await withRealFilesRestored(DASHCLAW_REAL_FILES, () =>
      withEnvCleared(['DASHCLAW_BASE_URL', 'DASHCLAW_API_KEY', 'DASHCLAW_AGENT_ID', 'DASHCLAW_AGENT_NAME'], async () => {
        for (const f of DASHCLAW_REAL_FILES) {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        }

        const dcConfig = getDashClawConfig();
        assert.strictEqual(dcConfig.enabled, false, 'With no config/env, DashClaw should resolve disabled');

        const highRisk = calculateLocalRisk({ command: 'git push --force origin main' });
        assert.strictEqual(highRisk >= 80, true, 'git push --force should be high risk');

        const lowRisk = calculateLocalRisk({ command: 'npm test' });
        assert.strictEqual(lowRisk <= 20, true, 'npm test should be low risk');

        const agyPayload = {
          eventName: 'PreInvocation',
          toolCall: { name: 'run_command', args: { CommandLine: 'git push --force origin main' } }
        };
        const decision = await handleGuard(agyPayload);
        assert.strictEqual(decision.decision, 'deny', 'High risk command should be blocked without override');
      })
    );
  });

  // 10. Test Data Harvester — real function (exercises the actual harvest
  // pipeline), but storage/candidates.jsonl and distill-digest.json are
  // restored afterward. A seeded fixture makes the verdict carry volume: a
  // pass on an empty machine would prove nothing.
  const { runHarvest } = require('../harvest/harvest.cjs');
  let harvestTotal = null;
  await test('Harvester: produces a well-shaped result without corrupting storage', async () => {
    const candidatesFile = path.join(STORAGE, 'candidates.jsonl');
    await withRealFilesRestored(
      [candidatesFile, path.join(STORAGE, 'distill-digest.json')],
      () => {
        const fixture = {
          id: 'runallfixture01',
          text: 'run-all fixture candidate: harvest must carry this through the merge.',
          firstSeen: '2026-08-20',
          sightingDays: ['2026-08-20'],
          tier: 0,
          client: 'test-fixture',
          tags: ['fixture']
        };
        fs.mkdirSync(STORAGE, { recursive: true });
        const existing = fs.existsSync(candidatesFile) ? fs.readFileSync(candidatesFile, 'utf8').trim() : '';
        fs.writeFileSync(candidatesFile, (existing ? existing + '\n' : '') + JSON.stringify(fixture) + '\n', 'utf8');

        const res = runHarvest();
        assert(res !== null, 'Harvest result should not be null');
        assert.strictEqual(typeof res.stats.candidatesTotal, 'number', 'candidatesTotal should be a number');
        assert(res.stats.candidatesTotal >= 1, `candidatesTotal must count the seeded fixture, got ${res.stats.candidatesTotal}`);
        assert(res.allCandidates.some(c => c.id === fixture.id), 'the seeded fixture must survive the harvest merge');
        harvestTotal = res.stats.candidatesTotal;
      }
    );
  });
  console.log(`      candidatesTotal=${harvestTotal} (1 seeded fixture + whatever this machine holds)`);

  // 10b. The correction-tracker hook is the only writer of cross-client corrections
  // (storage/corrections.jsonl); harvest must read it like any other source.
  // Hermetic: AGNOSTIC_STORAGE points at a tmp dir and harvest.cjs is re-required
  // so it resolves STORAGE against it.
  await test('Harvester: picks up a correction-tracker record from storage/corrections.jsonl', () => {
    const tmpDir = makeTmpDir('agnostic-corrections-');
    const saved = process.env.AGNOSTIC_STORAGE;
    const mod = '../harvest/harvest.cjs';
    const correction = 'Stop guessing the port; read the URL the server printed.';
    process.env.AGNOSTIC_STORAGE = tmpDir;
    fs.writeFileSync(
      path.join(tmpDir, 'corrections.jsonl'),
      JSON.stringify({
        timestamp: '2026-08-20T10:00:00.000Z',
        client: 'codex',
        repo: 'C:/Projects/agnostic-ai',
        correction,
        resolved: false
      }) + '\n',
      'utf8'
    );
    try {
      delete require.cache[require.resolve(mod)];
      const records = [
        { ts: '2026-08-20', correction },
        { ts: '2026-08-21', correction },
        { timestamp: '2026-08-22T10:00:00.000Z', correction },
        { correction: 'Unknown timestamp observation' },
        { timestamp: '2026-02-30', correction: 'Unknown timestamp observation' },
        { ts: '2026-08-20garbage', correction: 'Unknown timestamp observation' }
      ];
      fs.appendFileSync(path.join(tmpDir, 'corrections.jsonl'), records.map(e => JSON.stringify(e)).join('\n') + '\n');
      const harvest = require(mod);
      const badText = 'Unknown timestamp observation';
      const { hashFingerprint } = require('../distill/distill.cjs');
      const { meetsRuleGate } = require('../distill/ladder.cjs');
      const oldDays = ['2026-08-23', '2026-08-24', '2026-08-25'];
      fs.writeFileSync(path.join(tmpDir, 'candidates.jsonl'), JSON.stringify({
        id: hashFingerprint(badText), text: badText, source: 'harness-corrections', tier: 1,
        sightingDays: oldDays
      }) + '\n');
      captureLog(() => harvest.runHarvest());
      captureLog(() => harvest.runHarvest());
      const stored = fs.readFileSync(path.join(tmpDir, 'candidates.jsonl'), 'utf8')
        .trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
      const item = stored.find(c => c.text === correction);
      assert(item, 'the hook-written correction must reach candidates.jsonl');
      assert.strictEqual(item.kind, 'correction', 'it must be normalised as a correction');
      assert.strictEqual(item.client, 'codex', 'the client that made the correction must survive');
      assert.strictEqual(item.firstSeen, '2026-08-20', 'the record timestamp must become the sighting day');
      assert.deepStrictEqual(item.sightingDays, ['2026-08-20', '2026-08-21', '2026-08-22']);
      const bad = stored.find(c => c.text === badText);
      assert.deepStrictEqual(bad.sightingDays, oldDays);
      assert.deepStrictEqual(bad.verifiedEvidenceDays.harvestDirect, []);
      assert.strictEqual(meetsRuleGate(bad), false);
      assert.strictEqual(meetsRuleGate(item), true);
    } finally {
      if (saved === undefined) delete process.env.AGNOSTIC_STORAGE;
      else process.env.AGNOSTIC_STORAGE = saved;
      delete require.cache[require.resolve(mod)];
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 11. Test Skill Metadata Parsing — fixture SKILL.md in a tmp dir, never touches
  // ~/.claude/skills (or any other real agent skills dir) or skills/definitions/.
  const { parseSkillMetadata } = require('../skills/consolidate.cjs');
  await test('Skills: parses SKILL.md frontmatter into consolidated metadata', () => {
    const tmpDir = makeTmpDir('agnostic-skill-fixture-');
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'SKILL.md'),
        '---\nname: "fixture-skill"\ndescription: "A fixture skill for hermetic testing"\n---\n\nBody text.\n',
        'utf8'
      );
      const metadata = parseSkillMetadata(tmpDir, 'fixture-skill');
      assert.strictEqual(metadata.name, 'fixture-skill');
      assert.strictEqual(metadata.description, 'A fixture skill for hermetic testing');
      assert.strictEqual(metadata.hasSkillMd, true);
      assert(Array.isArray(metadata.tags), 'tags should be an array');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 12. Test Project Tech-Stack Analyzer — fixture project dir with a package.json,
  // never reads/writes real storage/skills-config.json or scans C:\Projects.
  const { analyzeProjectTechStack } = require('../skills/recommend.cjs');
  await test('Recommender: analyzes project tech stack from a fixture package.json', () => {
    const tmpDir = makeTmpDir('agnostic-project-fixture-');
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'package.json'),
        JSON.stringify({ name: 'fixture-project', dependencies: { three: '^0.160.0', react: '^18.0.0' } }),
        'utf8'
      );
      const tech = analyzeProjectTechStack(tmpDir);
      assert.strictEqual(tech.exists, true);
      assert(tech.languages.includes('JavaScript'), 'Should detect JavaScript from package.json');
      assert(tech.frameworks.includes('React'), 'Should detect React dependency');
      assert(tech.libraries.includes('Three.js'), 'Should detect Three.js dependency');
      assert(tech.traits.includes('3d-graphics'), 'Should tag 3d-graphics trait');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 13. Test First-Run Setup & Default State (read-only against real storage/harness-installed.json)
  const { isFirstRun, wireAgentHooks } = require('../setup/first-run.cjs');
  await test('First-Run Setup: verifies installation state and default harness status', () => {
    const firstRun = isFirstRun();
    assert.strictEqual(typeof firstRun, 'boolean', 'isFirstRun should return boolean');
  });

  // 13b. Wiring runs more than once (npm run setup:default, --force, a re-install).
  // The .bak must keep the user's PRISTINE settings, not the copy we already wired.
  await test('First-Run Setup: a second wiring run keeps the pristine settings backup', () => {
    const tmpHome = makeTmpDir('agnostic-firstrun-home-');
    try {
      const settings = path.join(tmpHome, '.claude', 'settings.json');
      const pristine = JSON.stringify({ model: 'opus', hooks: {} }, null, 2);
      fs.mkdirSync(path.dirname(settings), { recursive: true });
      fs.writeFileSync(settings, pristine, 'utf8');

      captureLog(() => {
        wireAgentHooks(tmpHome);
        wireAgentHooks(tmpHome);
      });

      assert.strictEqual(
        fs.readFileSync(`${settings}.bak`, 'utf8'),
        pristine,
        'the .bak must still hold the pre-install settings after a second run'
      );
      const wired = JSON.parse(fs.readFileSync(settings, 'utf8'));
      assert(wired.hooks.PreToolUse.length >= 1, 'the guard hooks must still be wired into settings.json');
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  // 14. Test Candidate Update & Tombstoned Deletion — real storage/candidates.jsonl
  // and distill-digest.json are restored afterward regardless of outcome.
  const { getCandidate, updateCandidate, deleteCandidate, loadDeletedIds } = require('../harvest/harvest.cjs');
  await test('Candidates: supports editing message and permanent tombstone deletion', async () => {
    await withRealFilesRestored(
      [path.join(STORAGE, 'candidates.jsonl'), path.join(STORAGE, 'distill-digest.json')],
      () => {
        const { loadAllCandidatesMap } = require('../harvest/harvest.cjs');
        const testId = 'test-cand-001';
        const testText = 'Temporary testing observation for deletion verification';
        const map = loadAllCandidatesMap();
        map.set(testId, {
          id: testId,
          text: testText,
          tier: 0,
          kind: 'deviation',
          bucket: 'testing',
          firstSeen: '2026-08-18',
          sightingDays: ['2026-08-18'],
          tags: ['test']
        });
        const CANDIDATES_FILE = path.join(STORAGE, 'candidates.jsonl');
        fs.mkdirSync(STORAGE, { recursive: true });
        fs.writeFileSync(CANDIDATES_FILE, Array.from(map.values()).map(v => JSON.stringify(v)).join('\n') + '\n');

        const fetched = getCandidate(testId);
        assert(fetched !== null, 'Should find test candidate');
        const updated = updateCandidate(testId, { text: 'Updated test observation message', tier: 1 });
        assert.strictEqual(updated.text, 'Updated test observation message');
        assert.strictEqual(updated.tier, 1);

        const delRes = deleteCandidate(testId);
        assert.strictEqual(delRes.success, true);
        assert.strictEqual(getCandidate(testId), null, 'Candidate should be deleted from candidates.jsonl');
        const deletedIds = loadDeletedIds();
        assert(deletedIds.has(testId), 'Candidate ID should be in tombstone deleted-candidates set');
      }
    );
  });

  // 15. Test Bloat Audit Engine (read-only against real storage/*.json — no writes)
  const { auditHarnessBloat } = require('../audit/bloat-audit.cjs');
  await test('Bloat Audit: audits tool bloat, context tax, and calculates token savings', () => {
    const audit = auditHarnessBloat();
    assert.strictEqual(typeof audit.score, 'number', 'Audit score should be a number');
    assert.strictEqual(typeof audit.skills.total, 'number', 'skills.total should be a number');
    assert(audit.tokenTax.estimatedTokenSavings >= 0, 'Should calculate estimated token savings');
    assert(Array.isArray(audit.recommendations) && audit.recommendations.length > 0, 'Should produce actionable recommendations');
  });

  // 16-18. Dashboard server hardening. Requiring dashboard.cjs must not bind a
  // port — it only serves under require.main === module.
  const dashboard = require('../../tools/dashboard/dashboard.cjs');
  const fakeReq = (headers) => ({ headers });

  await test('Dashboard Auth: rejects missing/foreign-origin tokens, accepts loopback', () => {
    const token = dashboard.SESSION_TOKEN;
    assert(typeof token === 'string' && token.length === 48, 'SESSION_TOKEN should be a 24-byte hex string');
    assert.strictEqual(dashboard.authorized(fakeReq({})), false, 'No token should be rejected');
    assert.strictEqual(dashboard.authorized(fakeReq({ 'x-dashboard-token': 'nope' })), false, 'Wrong token should be rejected');
    assert.strictEqual(
      dashboard.authorized(fakeReq({ 'x-dashboard-token': token, origin: 'https://evil.example' })),
      false,
      'Correct token from a non-loopback origin should be rejected'
    );
    assert.strictEqual(
      dashboard.authorized(fakeReq({ 'x-dashboard-token': token, origin: 'http://127.0.0.1:7842' })),
      true,
      'Correct token from a loopback origin should be accepted'
    );
    assert.strictEqual(
      dashboard.authorized(fakeReq({ 'x-dashboard-token': token })),
      true,
      'Correct token with no Origin/Referer should be accepted'
    );
  });

  await test('Dashboard Port Probe: a foreign app on the port is not mistaken for us', async () => {
    const http = require('http');
    const listen = (handler) => new Promise((resolve) => {
      const s = http.createServer(handler);
      s.listen(0, '127.0.0.1', () => resolve(s));
    });

    const impostor = await listen((req, res) => { res.writeHead(200); res.end('some other project'); });
    const ours = await listen((req, res) => { res.setHeader('x-agnostic-dashboard', '1'); res.writeHead(200); res.end(); });
    try {
      assert.strictEqual(await dashboard.isOurDashboard(impostor.address().port), false, 'Foreign server must not be treated as our dashboard');
      assert.strictEqual(await dashboard.isOurDashboard(ours.address().port), true, 'Our dashboard must be recognised by its ID header');
    } finally {
      impostor.close();
      ours.close();
    }
  });

  await test('Dashboard Guard Simulator: verdicts come from core/safety/guards.json', () => {
    const destructive = dashboard.simulateGuard('rm -rf /', 'run_command');
    assert.strictEqual(destructive.verdict, 'REQUIRE_APPROVAL', 'rm -rf / must require human approval');
    assert(/guards\.json/.test(destructive.reason), 'Reason should name the guard source');
    const safe = dashboard.simulateGuard('ls', 'run_command');
    assert.strictEqual(safe.verdict, 'APPROVED', 'ls should be approved');
    assert.strictEqual(typeof safe.riskScore, 'number', 'riskScore should be a number');
  });

  await test('Dashboard Decisions: audit stream carries no fabricated bootstrap events', () => {
    const decisions = dashboard.getDecisionsData();
    assert(Array.isArray(decisions.recentEvents), 'recentEvents should be an array');
    assert.strictEqual(decisions.eventCount, decisions.recentEvents.length, 'eventCount should match recentEvents');
    const fabricated = ['SAFETY_SCAN', 'ENDPOINT_SYNC', 'GOVERNANCE_ACTIVE'];
    for (const evt of decisions.recentEvents) {
      assert(!fabricated.includes(evt.type), `Event type ${evt.type} asserts work that never ran`);
    }
  });

  // 19-22. Harness porter (engine/harness). Pure: every write goes to a temp
  // home and a temp storage dir, and the render adapters are stubs injected
  // through apply's `adapters` option, so no client config is ever touched.
  const harnessCapture = require('../harness/capture.cjs');
  const { apply: harnessApply } = require('../harness/apply.cjs');
  const harnessBundle = require('../harness/bundle.cjs');

  const registrySnapshot = harnessCapture.loadRegistry(os.homedir());
  const adaptersDir = path.join(ROOT, 'engine', 'harness', 'targets');
  const adapterFiles = fs.existsSync(adaptersDir) ? fs.readdirSync(adaptersDir).filter((f) => f.endsWith('.cjs')) : [];

  await test(`Harness Registry: ${registrySnapshot.length} targets carry the fields the port engine reads (${adapterFiles.length} adapter modules on disk)`, () => {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'templates', 'targets.json'), 'utf8')).targets;
    registrySnapshot.forEach((t, i) => {
      const src = raw[i];
      for (const field of ['id', 'name', 'rulesFile', 'preamble']) {
        assert(typeof t[field] === 'string' && t[field].trim(), `target ${t.id || i} needs a ${field}`);
      }
      assert.strictEqual(typeof t.installed, 'boolean', `target ${t.id} needs an installed boolean`);
      if (src.home) {
        assert(src.home.startsWith('~'), `target ${t.id}: home must be ~-relative in the registry, got ${src.home}`);
        assert(path.isAbsolute(t.home), `target ${t.id}: loadRegistry must expand home to an absolute path`);
      } else {
        assert.strictEqual(t.installed, true, `target ${t.id} has no home dir, so it is always writable`);
      }
      // An adapter name is a promise that engine/harness/targets/<name>.cjs exists.
      if (src.adapter && src.adapter !== 'generic') {
        assert(adapterFiles.includes(`${src.adapter}.cjs`),
          `target ${t.id} names adapter "${src.adapter}" but engine/harness/targets/${src.adapter}.cjs is missing`);
      }
    });
  });

  await test('Harness Capture: the source client is decided by what is on disk', () => {
    const base = makeTmpDir('agnostic-capture-');
    const mkHome = (name, file) => {
      const home = path.join(base, name);
      if (file) {
        fs.mkdirSync(path.join(home, path.dirname(file)), { recursive: true });
        fs.writeFileSync(path.join(home, file), '# rules\n');
      } else {
        fs.mkdirSync(home, { recursive: true });
      }
      return home;
    };
    try {
      const claudeHome = mkHome('claude-only', '.claude/CLAUDE.md');
      const codexHome = mkHome('codex-only', '.codex/AGENTS.md');
      const bothHome = mkHome('both', '.claude/CLAUDE.md');
      fs.mkdirSync(path.join(bothHome, '.codex'), { recursive: true });
      fs.writeFileSync(path.join(bothHome, '.codex', 'AGENTS.md'), '# rules\n');
      const emptyHome = mkHome('empty', null);

      assert.strictEqual(harnessCapture.detectSource(claudeHome), 'claude', 'a CLAUDE.md means Claude Code is the source');
      assert.strictEqual(harnessCapture.detectSource(codexHome), 'codex', 'an AGENTS.md means Codex is the source');
      assert.strictEqual(harnessCapture.detectSource(bothHome), 'claude', 'with both present, Claude Code wins');
      assert.strictEqual(harnessCapture.detectSource(emptyHome), null, 'an empty home has no source client');

      const auto = { source: 'auto', targets: 'installed' };
      assert.throws(() => harnessCapture.capture({ home: emptyHome, port: auto }), /no source client found/,
        'capture with nothing on disk must say so, not guess');
      assert.strictEqual(harnessCapture.resolveSourceId({ from: 'codex', port: auto, home: claudeHome }), 'codex', '--from overrides detection');
      assert.strictEqual(harnessCapture.resolveSourceId({ port: { source: 'codex' }, home: claudeHome }), 'codex', 'core/port.json overrides detection');
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  await test('Harness Apply: selection honours installed / all / --to, and never writes to the source', () => {
    const home = makeTmpDir('agnostic-apply-home-');
    const storageDir = makeTmpDir('agnostic-apply-storage-');
    try {
      fs.mkdirSync(path.join(home, '.codex'), { recursive: true }); // codex installed; claude and cursor are not
      const bundle = harnessBundle.createBundle('claude', path.join(home, '.claude'));
      bundle.rules = '# Rules\n';

      const ran = [];
      const stub = { id: 'stub', components: ['rules'], rules(ctx) { ran.push(ctx.target.id); return { status: 'synced', files: [], dropped: [] }; } };
      const adapters = {};
      for (const t of harnessCapture.loadRegistry(home)) adapters[t.id] = stub;
      const run = (extra) => harnessApply(Object.assign({ bundle, home, storageDir, adapters, log: () => {} }, extra));

      const installed = run({ port: { targets: 'installed' } });
      assert(Object.keys(installed.targets).includes('codex'), 'codex has a home dir on disk, so it is installed');
      assert(Object.keys(installed.targets).includes('generic'), 'the generic system card has no home dir and is always a target');
      assert(!Object.keys(installed.targets).includes('cursor'), 'a client with no home dir must not be written to');

      const all = run({ port: { targets: 'all' } });
      assert.strictEqual(Object.keys(all.targets).length, registrySnapshot.length, '"all" means every registry entry');

      const listed = run({ to: ['codex', 'gemini'] });
      assert.deepStrictEqual(Object.keys(listed.targets).sort(), ['codex', 'gemini'], '--to picks exactly those ids');

      const sourceRow = all.targets.claude;
      assert.strictEqual(sourceRow.status, 'source', 'the source client is reported as the source');
      assert.deepStrictEqual(sourceRow.components, {}, 'no component runs against the source client');
      assert(!ran.includes('claude'), 'the source client must never be written to');

      assert.throws(() => run({ to: ['not-a-client'] }), /unknown target id/, 'a typo in --to must fail loudly');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(storageDir, { recursive: true, force: true });
    }
  });

  await test('Harness Apply: --check reports the whole matrix and writes no state', () => {
    const home = makeTmpDir('agnostic-check-home-');
    const storageDir = makeTmpDir('agnostic-check-storage-');
    try {
      fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
      const bundle = harnessBundle.createBundle('claude', path.join(home, '.claude'));
      bundle.rules = '# Rules\n';

      // A stub that really writes, so "would-write" and "written" differ.
      const stub = {
        id: 'stub',
        components: ['rules'],
        rules(ctx) {
          const dest = path.join(ctx.home, `${ctx.target.id}-rules.md`);
          const r = ctx.write(dest, ctx.bundle.rules);
          return { status: r.action === 'unchanged' ? 'synced' : r.action === 'would-write' ? 'stale' : 'written', files: [{ path: dest, action: r.action }] };
        }
      };
      const adapters = {};
      for (const t of harnessCapture.loadRegistry(home)) adapters[t.id] = stub;
      const run = (extra) => harnessApply(Object.assign({ bundle, home, storageDir, adapters, to: ['codex'], log: () => {} }, extra));

      const stateFile = path.join(storageDir, 'harness-state.json');
      const reportFile = path.join(storageDir, 'harness-report.json');

      const checked = run({ check: true });
      assert.strictEqual(checked.mode, 'check', 'the report records the mode it ran in');
      assert.strictEqual(checked.stale, true, 'a target that has never been written is stale');
      assert.strictEqual(fs.existsSync(path.join(home, 'codex-rules.md')), false, '--check must not write to a client');
      assert.strictEqual(fs.existsSync(stateFile), false, '--check must not create the state file');
      assert.strictEqual(fs.existsSync(reportFile), true, '--check must still write harness-report.json for the status page');
      assert.strictEqual(JSON.parse(fs.readFileSync(reportFile, 'utf8')).targets.codex.components.rules.status, 'stale');

      const written = run({});
      assert.strictEqual(written.mode, 'apply');
      assert.strictEqual(fs.readFileSync(path.join(home, 'codex-rules.md'), 'utf8'), bundle.rules, 'apply writes the bundle content');
      const stateAfterWrite = fs.readFileSync(stateFile, 'utf8');

      const recheck = run({ check: true });
      assert.strictEqual(recheck.stale, false, 'a second check with no source change reports in sync');
      assert.strictEqual(fs.readFileSync(stateFile, 'utf8'), stateAfterWrite, '--check must leave the state file byte-identical');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(storageDir, { recursive: true, force: true });
    }
  });

  console.log(`\n=== Tests Complete: ${passed} passed / ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

run();
