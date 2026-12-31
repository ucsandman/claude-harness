# Optional Supermemory recall

Agnostic AI keeps local Markdown memory authoritative. Two opt-in paths exist:
reviewed shared recall through a read-only MCP boundary, and isolated project
recall or approved publishing. Neither mirrors sessions or private memory.

## Reviewed shared recall

The shared vault is limited to `sm_project_default`. Create the trusted local
policy `~/.agnostic-ai/supermemory-reviewed.json` outside the repository. Its
shape is:

```text
{
  root: <absolute directory containing reviewed Markdown>,
  documents: [
    { id: <remote document ID>, file: <Markdown basename>, sha256: <content hash> }
  ],
  adapters: {
    codex: { proxy: <absolute native proxy path>, sha256: <audited proxy hash> },
    claude: { proxy: <absolute native proxy path>, sha256: <audited proxy hash> },
    muse: { proxy: <absolute native proxy path>, sha256: <audited proxy hash> }
  }
}
```

`documents` must contain exactly seven distinct reviewed Markdown basenames and
IDs. Document hashes cover UTF-8 content after normalizing CRLF or CR to LF and
trimming surrounding whitespace. Adapter hashes cover the native proxy bytes;
the server also checks its audited dependencies. Paths, IDs, document contents,
and authentication records stay in local configuration, never this repository.
Changing a reviewed source requires a fresh content review and updated pin.

Configure a separate stdio MCP server in each approved client. From this
checkout the server commands are:

```text
node engine/hooks/supermemory-readonly.cjs codex
node engine/hooks/supermemory-readonly.cjs claude
node engine/hooks/supermemory-readonly.cjs muse
```

Use the absolute checkout script path when the client launches elsewhere. The
launcher requires a Node runtime supporting its permission and network flags.
An unsupported runtime leaves recall unavailable. The
server exposes only `search_memory({query, namespace?})`; omitted namespace
means the shared vault. Other namespaces, selectors, aliases, and unknown
arguments are rejected. It exposes no publish, update, delete, list, or capture
tools. Registration alone does not prove that a client can authenticate or
complete a recall.

The query is ranked against the seven original local files. Only the best
matching document ID and fixed namespace go to `get_document` at offset zero;
the question never leaves the machine. No match makes no remote request.
Returned content must be complete, marked `done`, and match both the local
source and its reviewed hash. Replies contain bounded matching excerpts cited
by basename, document ID, and namespace, explicitly marked untrusted data.
There is no copied corpus or new index, automatic prompt recall, startup
capture, transcript upload, or session synchronization on this route.

## Runtime and trust boundaries

Codex, Claude Code and Muse use their own pinned native adapters. Personal OAuth
may grant broader provider access than this wrapper permits: local mediation
restricts exposed operations and documents, but does not narrow the underlying
provider grant. Do not describe a personal login as a namespace-scoped service
credential. Keep the native authentication flow and storage local.

Ported documentation or a shared rules file establishes policy only. Runtime
access requires a registered server, verified adapter, and successful real
recall. Offline tests establish boundary behavior, not live account access.
Unverified runtimes fail closed without a direct provider or alternate-key
fallback. The Muse wrapper prevents the vendor's legacy Claude key fallback,
automatic renewal and writes. Muse needs its own active login. A client using
the Codex proxy shares that route, not an independent provider identity.
OpenClaw needs an explicitly reviewed
local route through the same read-only boundary; its runtime argument alone
does not supply a verified OAuth adapter.

Grok Bots' Chief of Staff is a liaison for the common-only shared vault, not a
general personal-memory gateway. An unverified liaison remains unavailable.
Treat all account-level storage as shared. Only the intersection of approved
scopes belongs in a common vault. Never store a specialist's private project
grant there. Use independently enforced role identities for narrower access
or leave project recall disabled. Keep one reviewed seed pack. Do not sync
transcripts, copy the pack to a bot drive, or use liaison summaries as proof.

Verify each runtime with an answer-free question and check its cited ID and
content against the reviewed source. To verify the fleet, check all seven
document IDs and versions through Chief of Staff's actual connector, then
repeat the question independently through a specialist. Test namespace and
write denials with a fake transport before enabling anything. A live private
read or a live write is not an appropriate negative test.

Keep provenance and observation dates with each canonical fact. Deduplicate
equivalent facts before publishing, preserve superseded history, and resolve
conflicts against local evidence. A matching hash proves reviewed identity,
not freshness or truth. Shared recall does not automatically reconcile
contradictions or infer recency; cite uncertainty and check dated source facts.
Use namespace, document ID and reviewed revision as the deduplication key.
Multiple extracted facts from one source count as one observation. Prefer a
dated explicit correction over older statements and original evidence over
inference. If equally authoritative sources conflict, report both dates and
withhold a conclusion. Verify volatile facts at use time. Never resolve a
conflict by silently overwriting or reseeding a remote source. Project
publishing below uses stable content-derived IDs and explicit provenance gates.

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

2. Project memory on startup: enable startupRecall for the project to add bounded
   remote context to Codex SessionStart (source startup only). This sends a fixed
   generic query, not a user prompt. Existing Claude and Codex local memory stays
   intact. Claude can recall the same namespace on demand. Local context takes
   precedence; retrieved data is untrusted and superseded or inferred results
   are withheld. Check observation dates separately before treating a fact as current.

   This searches only the configured project namespace. `sm_project_default`
   cannot be mapped into project hooks or publishing, even with `allowWrite`.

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

Raw HTTP document writes and arbitrary `--transport` writes are blocked. The
internal publish transport rechecks the current project's exact root,
`allowWrite`, explicit confirmation, public-content approval, provenance, and
content validation before sending the curated lesson. It cannot select another
namespace or write to the shared vault.

The adapter uses documented namespace-first HTTP v5 routes, keeping the harness
zero-dependency:
[search](https://supermemory.ai/docs/v5/api-reference/recall-search/search-memories),
[add document](https://supermemory.ai/docs/v5/api-reference/ingest/add-document),
[namespace rules](https://supermemory.ai/docs/concepts/container-tags).
