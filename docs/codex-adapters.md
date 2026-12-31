---
name: codex-adapters
description: "How the Codex side of the harness is wired: adapters in hooks/adapters, what the port carries, what Codex lacks"
context:
  triggers:
    keywords: ["codex", "config.toml", "spawn_agent", "astra", "gpt-5", "codex harness"]
  clients: ["claude", "codex"]
  priority: 50
---
# Codex adapters

The Codex-only hook adapters that sit beside the shared guards. Guard behavior and overrides for the shared set: [guards.md](guards.md). How Codex loads them: [parity.md](parity.md).

Codex runs the shared guards from generated hooks in `~/.codex/config.toml`. Three Codex-only pieces sit beside them:

- `hooks/adapters/codex-rewrite.cjs` — PreToolUse on `Bash`. Runs `rtk hook claude`
  and re-emits its rewrite as `permissionDecision: allow` + `updatedInput`.
  `repowise-rewrite` is disabled here since 2026-09-05: `repowise` is a Store-Python
  script that does not launch inside Codex's sandboxed pwsh (exit 1, empty output,
  11 ms), so every rewritten `npm test` cost a wasted ~35k-token turn (9 of 9
  sessions that day).
  `CODEX_REWRITE_OFF=1` disables. Probe: pipe a `git status` payload, expect
  `rtk git status`.
- `hooks/adapters/codex-delegate-guard.cjs` — PreToolUse on `Bash|apply_patch|spawn_agent|wait_agent`,
  SessionStart, UserPromptSubmit. Rewrites any `wait_agent` with `timeout_ms` under
  600000 to 600000 via `updatedInput` (every wait return is a full ~34k-token turn;
  three 10s polls cost 100k on 2026-09-05), and logs every other tool name it sees
  as `seen` so the "are collab tools hookable" question is answered from data.
  Delegate-first for an astra main loop, the Codex
  twin of `fable-delegate-guard`: gated on the `model` field every Codex hook payload
  carries, so sol/terra/luna children run free. Denies code-writing through the shell
  outside `~/.claude`, `~/.codex`, temp; budgets `apply_patch` to 12 patches of <=120
  added lines per `turn_id`. A `spawn_agent` rule (deny an astra child unless
  `agent_type` is `advisor`) is coded but inert: Codex 0.153.4 does not route
  collaboration tools through PreToolUse (verified live 2026-09-05), so child model
  choice is AGENTS.md prose. Briefs once per session with the routing rule
  (terra default, sol for many-files/root-cause/auth, luna for lookups). Shares the
  shell classifier with the Fable guard (required from agnostic-ai). Overrides:
  `# ASTRA_OK: <why>`, "hands-on" in a prompt, `CODEX_DELEGATE_GUARD=off`.
  Log `~/.agnostic/codex-delegate-guard.jsonl`, `--report`. Probe:
  `node engine/hooks/tests/codex-delegate-guard-probe.cjs` (29 checks, pass and fail both).
  Born 2026-09-05: 224 sessions, 33,407 shell calls, zero spawns since June.
- `hooks/codex-memory-inject.cjs` — SessionStart. Loads `~/.agnostic/feedback.md` first, then the project map, the named
  facts under `~/.agents/memory`, and `MEMORY.md` for the cwd's Claude project slug,
  using regular Markdown files contained within the memory roots.

## Learning from a blocked action

`npm run setup` creates an empty `~/.agnostic/feedback.md` for the current
user. For an existing install, run `npm run sync` and `npm run port` after
updating. Start a fresh session. Your lessons stay on your machine.

Claude Code and Codex load the notes at startup. The hook adapters carry
them to Gemini CLI, Cursor and Antigravity. Grok Build gets a global rule
and a permission-denial listener. Other clients rely on instructions and
local file access. Sync also updates existing OpenClaw workspace instructions
under the home directory, Hermes' existing SOUL file and grok-dev's global
instructions. Hosted agents without a local instruction surface need their
own integration.

The shared rules require reading feedback before planning or using tools.
Codex uses its original `~/.codex/feedback.md` only until the shared store exists.
Sync never imports private notes from another client. Review them before moving any.
The local guards record a short situation and safer action at denial time, once per
lesson. Only reviewed text from `engine/hooks/lib/feedback.cjs` is written automatically.
The recorder never copies payloads, paths or denial messages. For an uncovered
hook or a new cause, the agent adds a sanitized note after checking the file.
Lessons cannot grant permission. A recording failure leaves the guard decision intact.

Startup includes up to 6,000 characters. The agent reads the file directly if the
copy is missing or truncated. Keep the file under 64 KiB. Symlinks and hard links
are rejected. Run `npm run test:feedback` for temporary-home checks of setup,
denial handling, duplicate suppression, privacy and startup. Run
`node engine/sync/feedback.cjs --check` to check local wiring without writing.

`secret-guard.cjs` scans patch additions and move destinations. Placeholder matches
do not suppress later credential matches. `rm-guard.cjs` checks patch deletions.

## Repeated hook failures after importing Claude settings

Codex can load both `hooks.json` and `config.toml`. The imported copy of
`gate-freeze.cjs` lacks its repository-relative dependency. Raw `rtk hook claude`
can also request a rewrite without the permission decision Codex requires.
The port disables those two imports only when the corresponding script exists
and the generated matcher covers the imported tools. It also checks other imported
PreToolUse scripts for identical source, allowing the live copy to include feedback
recording. One command can otherwise produce two identical warnings. The port
retains the original trust records and leaves custom commands alone.

On Windows, Impeccable can pass a POSIX command to PowerShell. The optional
[private overlay](private-overlay.md) selects the reviewed Windows launcher.
Run `node engine/harness/cli.cjs apply --to codex --dry-run` to preview,
then repeat without `--dry-run`. Start a fresh Codex session and verify a
shell command and a file edit. Existing sessions can retain old registrations.
