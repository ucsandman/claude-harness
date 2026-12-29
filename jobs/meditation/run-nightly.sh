#!/usr/bin/env bash
# Nightly meditation runner — invoked by Windows Task Scheduler (6:40am).
# Headless Claude session runs the /meditate skill: Opus nightly, Fable on
# Sundays (weekly synthesis), xhigh effort. Bills the subscription.
#
# The session runs with bypassPermissions (see the WHY block below), so its
# blast radius is bounded by removing capability instead of by asking:
#   - no MCP servers            -> --strict-mcp-config with no --mcp-config, so
#                                  offlocal/sidetap/xapi/dashclaw-local (email,
#                                  SMS, phone, deploy) do not exist in-session
#   - no machine credentials    -> CLAUDE_HEADLESS_MEDITATION=1 makes the
#                                  $BASH_ENV loader skip .secrets.env, so no
#                                  Stripe/Neon/Clerk/Resend key is in any Bash env
#   - no Anthropic API key      -> unset below; the run bills the subscription
#   - behavioural limits        -> the /meditate skill forbids external actions
#                                  and stages by explicit pathspec only
export CLAUDE_HEADLESS_MEDITATION=1
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN

# claude is a native Windows .exe, so MSYS rewrites any argument that starts
# with "/" into a Windows path. Without this, -p "/meditate nightly" arrives as
# "C:/Program Files/Git/meditate nightly". Verified 2026-08-11.
export MSYS_NO_PATHCONV=1

CLAUDE_HOME="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
CLAUDE_BIN="${CLAUDE_BIN:-$(command -v claude || echo "$HOME/.local/bin/claude")}"
LOG="$CLAUDE_HOME/logs/meditation/run.log"
mkdir -p "$CLAUDE_HOME/logs/meditation"

if [ "$(date +%u)" = "7" ]; then
  MODE="weekly"; MODEL="fable"; FALLBACK_MODEL="opus"
else
  MODE="nightly"; MODEL="opus"; FALLBACK_MODEL="sonnet"
fi

# WHY bypassPermissions (decision by Wes, 2026-08-11, aware of the tradeoff):
# Claude Code has a built-in "sensitive file" gate on everything under
# ~/.claude/. In a headless session it blocks EVERY write the meditation loop
# needs, and the first live run produced zero artifacts because of it. All
# narrower options were tested against a real session and FAILED:
#   --permission-mode acceptEdits              -> denied
#   --allowedTools "Write(...meditations/**)"  -> denied (Write(path) rules are
#                                                 not matched by file checks)
#   --allowedTools "Edit(...meditations/**)"   -> denied (an explicit allow rule
#                                                 does not lift the gate)
# Only bypassPermissions works. The blast radius is bounded by the four
# mitigations listed at the top of this file, not by the permission prompt.
# --allowedTools is deliberately omitted — under bypass it does not bind, so
# listing it would only mislead a reader into thinking the tools are limited.
# --strict-mcp-config with no --mcp-config = zero MCP servers. This is the one
# limit that DOES bind under bypassPermissions: a tool that was never loaded
# cannot be called, so the email/SMS/phone/deploy tools are simply absent.
CMD=("$CLAUDE_BIN" -p "/meditate $MODE" --model "$MODEL" --effort xhigh
  --permission-mode bypassPermissions --strict-mcp-config)

if [ -n "$MEDITATE_DRYRUN" ]; then
  echo "DRYRUN mode=$MODE model=$MODEL"
  printf '%q ' "${CMD[@]}"; echo
  exit 0
fi

TODAY="$(date +%F)"
DIGEST="$CLAUDE_HOME/meditations/digests/$TODAY.html"
LINE="$CLAUDE_HOME/meditations/digests/latest-line.txt"

{
  echo "=== run $(date '+%Y-%m-%d %H:%M:%S') mode=$MODE model=$MODEL ==="

  # Start only on a live claude.ai subscription login. When that login ends, the CLI falls back
  # to the sign-in from `ant auth login`, which bills a Claude Console organization, and says so
  # only in this log (38 launches, 2026-12-10 to 12-29; that sign-in had expired too, so all
  # failed). Unsetting ANTHROPIC_API_KEY above does not cover it, and a model retry shares the
  # login. The line is written because FleetBriefing7am sends no board without a fresh one, so an
  # ended login silenced the surface that could report it. It is not the file the doctor watches
  # (latest.html, jobs/install.cjs), so a refused run stays red there. ISO dates sort as text.
  STATUS="$("$CLAUDE_BIN" auth status --json 2>&1 </dev/null)"
  ENDS="$(sed -n 's/.*"loginExpiresAt": *"\([^"]*\)".*/\1/p' <<<"$STATUS")"
  if ! grep -q '"authMethod": *"claude.ai"' <<<"$STATUS" || [[ -n "$ENDS" && "$ENDS" < "$(date -u +%FT%T)" ]]; then
    echo "MEDITATION NOT STARTED: claude auth status does not report a live claude.ai login (ends: ${ENDS:-not given})"
    printf '%s\n' "[ASK] The Claude login on this PC has ended or cannot be read, so the meditation did not run and other Claude night jobs are probably stopped too. 1. open PowerShell; 2. type claude auth login and press Enter; 3. click Authorize on the browser page that opens." > "$LINE"
    exit 1
  fi
  cd "$CLAUDE_HOME" && "${CMD[@]}"
  RC=$?
  echo "=== done rc=$RC ==="

  # Fable has its own weekly cap, separate from the subscription's. On
  # 2026-08-16 the Sunday run died on its first token ("You've reached your
  # Fable 5 limit") and the week got NO synthesis at all — the one night that
  # matters most. A weekly synthesis on opus beats no weekly synthesis, so fall
  # back once. Guarded on the missing digest so a fable run that did its work
  # and then failed late is never re-run and never double-writes.
  # Weekdays get the same bounded retry; Opus and Sonnet share subscription quota.
  if [ "$RC" -ne 0 ] && [ -n "$FALLBACK_MODEL" ] && [ ! -f "$DIGEST" ]; then
    echo "=== $MODEL unavailable (rc=$RC) — retrying $MODE on $FALLBACK_MODEL ==="
    MODEL="$FALLBACK_MODEL"
    CMD=("$CLAUDE_BIN" -p "/meditate $MODE" --model "$MODEL" --effort xhigh
      --permission-mode bypassPermissions --strict-mcp-config)
    cd "$CLAUDE_HOME" && "${CMD[@]}"
    RC=$?
    echo "=== retry done rc=$RC ==="
  fi

  # Artifact self-check. The headless session exits 0 even when it writes
  # nothing at all — proven by the first live run, which was blocked by the
  # sensitive-file gate and still returned rc=0. So rc cannot be trusted alone.
  # Require today's digest AND a latest-line.txt touched in the last 24h,
  # because briefing.py keys the email line off that same freshness window.
  if [ ! -f "$DIGEST" ] || [ -z "$(find "$LINE" -mmin -1440 2>/dev/null)" ]; then
    echo "MEDITATION FAILED: no artifacts (want $DIGEST + fresh $LINE)"
    exit 1
  fi

  # Artifacts existing does not mean the session succeeded — it may have written
  # the digest and then failed. Propagate the session's own exit code. Kept
  # BEFORE the final echo on purpose: as the last command in this block, a
  # false test would become the script's exit status and fail every good run.
  [ "$RC" -ne 0 ] && { echo "MEDITATION FAILED: session rc=$RC"; exit "$RC"; }

  echo "=== artifacts ok: $TODAY.html + fresh latest-line.txt ==="
} >> "$LOG" 2>&1
