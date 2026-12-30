# Optional Supermemory v5 integration

Agnostic AI keeps local Markdown memory, provenance, recurrence gates and the
context graph. Supermemory adds opt-in semantic search over reviewed public-safe
engineering lessons, not a cloud mirror of the user.

## Enable one project

Use a namespace-restricted key from [Supermemory](https://console.supermemory.ai/keys).
Set SUPERMEMORY_API_KEY in the agent process; never put it in a repository,
command line, log, or config file.

Create ~/.agnostic-ai/supermemory.json outside any repository. There is no default
namespace or bulk upload. Fictional configuration:

    {
      "version": 1,
      "projects": [
        {
          "root": "C:\\Projects\\example",
          "namespace": "example-engineering",
          "startupRecall": false,
          "allowWrite": false
        }
      ]
    }

Set root to the exact Git root (or exact non-Git directory). Paths are canonicalized;
a nested repo or another worktree needs its own explicit mapping. Namespaces
must be unique across configured roots. Use namespace-scoped credentials; never
use an organization-master key on untrusted machines.

## Three workflows

1. Explicit semantic recall: in a supported prompt hook send "@recall widget
   regression lessons" as the entire user prompt. Only that deliberately entered
   short, public-safe query is sent. Ordinary prompts, machine turns,
   transcripts, files and sessions remain local. Alternatively run the command
   below from an enabled project, then type the query into stdin (Ctrl-Z then
   Enter on Windows, Ctrl-D on Unix).

       node ~/.claude/hooks/lib/supermemory.cjs recall

2. Shared memory on startup: enable startupRecall for the project to add bounded
   remote context to Codex SessionStart (source startup only). This sends a fixed
   generic query, not a user prompt. Existing Claude and Codex local memory stays
   intact. Claude can recall the same namespace on demand. Local context takes
   precedence; retrieved data is untrusted and stale or inferred results are withheld.

3. Curated lesson publishing: save the canonical local fact first, verify
   provenance and recurrence, and get explicit operator approval for the
   exact public-safe summary. Enable allowWrite only for the intended project.
   Run the command below and type approved JSON into stdin, never an argument.

       node ~/.claude/hooks/lib/supermemory.cjs publish --confirm-public

   Fictional example:

       {"content":"A synthetic widget regression caught duplicate totals.","observedAt":"2026-12-29T00:00:00Z","provenance":"operator","approvedPublic":true}

   For observed patterns supply signals (at least 3) and sessions (at least 2)
   after applying the existing 30-day weighting rule. The command checks counts,
   not evidence. The operator must review the exact content; it does not read
   files or transcripts. Never export secrets, private notes, personal data,
   proprietary code, customer records, or credentials. The shape scanner is a
   backstop, not a guarantee that text is public-safe.

The first accepted write creates a namespace. Stable content-based document IDs
prevent duplicate submissions of identical lessons; queued is not indexed or
confirmed retrievable. No automatic retry, deletion, boundary relaxation, or
paid fallback. Review withdrawn remote lessons in the provider console. Search
is time-bounded, filtered to the curated source marker and fail-open for local
work. The explicit CLI works even without a prompt hook.

The adapter uses documented namespace-first HTTP v5 routes, keeping the harness
zero-dependency:
[search](https://supermemory.ai/docs/v5/api-reference/recall-search/search-memories),
[add document](https://supermemory.ai/docs/v5/api-reference/ingest/add-document),
[namespace rules](https://supermemory.ai/docs/concepts/container-tags).
