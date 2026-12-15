---
name: knowledge-base
description: >-
  Use when the user asks to look up, save, validate, reconcile, or distill durable team knowledge in
  the private knowledge base (OKF records): past decisions, lessons, precedents, or prior incidents,
  or to import a completed plan. Do NOT use for finding code or files (that is repo-search), writing
  new documents or templates, compressing Markdown (that is md-compress), or general explanations.
argument-hint: <operation> <private-kb-root> <scope-or-request>
---

# Knowledge Base

## 1. Role & Scope

This skill owns validated private-KB retrieval, capture, reconciliation, and distillation. OKF means
Open Knowledge Format: the Markdown/frontmatter representation and indexing convention for persisted
concepts, not a topic or an excuse to retain raw conversation. The configured private-KB root is
authoritative and lives outside `<agents-root>` at the platform-specific `agent-knowledge-base`
location. Its scope and subject `index.md` files are private-KB navigation indexes.

The skill is selected for a private-KB lookup, capture, validation, distillation, or completed-plan
import. It returns validated knowledge or deterministic receipts; it does not let runtime
instructions override the configured root, infer semantic ownership, or preserve speculation.

`/mandatory-task-log` closes before the KB receives its distilled residue; the KB never owns that
ledger.

## 2. Usage

```text
/knowledge-base <operation> <private-kb-root> <scope-or-request> # retrieve, validate, or distill private KB knowledge
```

The unannotated grammar is:

```text
/knowledge-base <operation> <private-kb-root> <scope-or-request>
```

Required: the configured private-KB root and the operation-specific scope or request path. Use the
command catalog for exact JSON/request-file forms.

**Execution rule:** This skill is executed by running
`bun <agents-root>/scripts/knowledge-base.ts <command> <arguments>`. Never read `knowledge-base.ts`
source code to understand its behavior - run it. The `--help` flag prints the usage contract. The
`search` command returns `kbInfo` with `resolvedRoot` and `availableIndexes` so you know the KB root
and all scope folders without `ls`-ing directories.

## 3. Immutable Operational Rules

- Use the configured KB root and its scope names as authoritative. Keep retrieval read-only; **Never
  store raw chat**, secrets, speculation, or logs.
- Concept paths match `^(<kb-scope>|shared)/<subject>/<concept>\.md$`. Every root and subject
  directory has `index.md`; every concept has required frontmatter `type`, `title`, `description`,
  and `tags` plus source and verification evidence.
- Private-KB discovery uses repo-search's explicit private-KB local-only mode against the configured
  private-KB root. Direct /repo-search calls keep their default behavior; the private-KB mode is
  selected only by the Knowledge Base caller.
- Do not create a new concept when an existing matching concept can be safely updated. Do not move,
  delete, or merge concepts during reconciliation. Ambiguous ownership is a user decision.
- Use the owning command and the required absolute temporary request-file transport for writes. A
  missing scope folder is valid for `new-primary` only (search never creates it); `writeText`
  recursively creates missing concept, subject, scope, and root directories. For `new-primary`,
  capture recursively creates missing concept, subject, scope, and root directories; it writes the
  concept and all three index.md files.
- For a concept update, guard each changed Markdown source with `/md-compress` `guard` (no-edit
  validation) or `begin`/`finalize` (with edit), then validate OKF structure and protected content.
  A compression backup is outside the KB tree.
- Atomic `approve --context` is the normal lifecycle route. Use context resolution only for recovery
  and follow exactly the returned lifecycle action.

## 4. Input & Context Schema

- **Required:** Configured private-KB root plus a query, or an approved absolute request path; plan
  import takes one completed six-section plan path. A concept write also requires one explicit
  `<kb-scope>`/`shared` destination scope.
- **Optional:** One to four distinct batch queries, related-concept candidates, or a guarded
  reconciliation packet. Duplicate normalized queries are invalid.
- **Context:** Validated OKF metadata and private-KB indexes, source evidence, local discovery
  receipts, current concept contents, ownership dispositions, and returned write receipts.
- **Unknowns:** Conflicting facts, invalid metadata, unavailable source evidence, unclear semantic
  owner, or invalid operation requires a stop. A missing private-KB scope folder is initialized by a
  new-primary capture.

## 5. Ordered Execution Chain

```text
root and scope -> retrieve evidence -> choose disposition -> guarded write
                -> OKF validation -> receipt and handoff
```

1. **Intake:** Resolve the configured root, selected KB scope or request schema, and ownership
   boundary. Retrieve context at the point it can change a decision.
2. **Retrieve:** Use validated concept records, the combined search command, or `related` to find
   current candidates. repo-search reads the configured KB root in private-KB local-only mode.
3. **Decide:** For each atomic lesson, choose one explicit disposition: `new-primary` when no
   concept owns it, `update-existing` when one does, or `link-related` when another concept supplies
   context. One canonical owner is required for reconciliation. A concept that only gives background
   never owns the lesson. Example: no concept owns lesson L, and concept C only gives background for
   L. Then L is `new-primary` (L becomes its own concept) and C gets a `link-related` link from L.
   So the answer is `new-primary` for L plus `link-related` for C. Never make C own L, never use
   `link-related` for L itself, and never make both `new-primary`.
4. **Write or import:** For one concept, run `capture` with metadata, body, and evidence as separate
   positional arguments. For coordinated multi-concept changes, materialize the reconciliation
   request through the fixed TypeScript writer, then run `reconcile`. Validate metadata, links,
   preconditions, and every returned receipt before applying writes.
5. **Guard and verify:** For no-edit validation run `/md-compress` `guard`. For changed Markdown run
   these steps in this order: first `begin`, then edit, then `finalize`. Then validate OKF and
   indexes, and return receipts. If evidence or authority fails, preserve the existing KB and stop.

### Single-concept capture command

Use this exact command shape for one new concept:

```text
bun <agents-root>/scripts/knowledge-base.ts capture <private-kb-root> <concept-relative-path> <metadata-json> <body> <evidence>
```

`<concept-relative-path>` is `<kb-scope-or-shared>/<subject>/<concept>.md`. `<metadata-json>` must
be one valid JSON object with type, title, description, and tags; `<body>` and `<evidence>` are
separate positional arguments. Metadata JSON, body, and evidence are separate positional arguments
and must each be passed as one shell argument. Capture does not take a request-file path and does
not use `write-json.ts`. Quote each argument for the caller's shell.

Example:

```text
bun <agents-root>/scripts/knowledge-base.ts capture "<private-kb-root>" "<kb-scope>/<subject>/<concept>.md" '{"type":"reference","title":"Example","description":"One-line summary","tags":["example"]}' "## Context\n\nObserved situation.\n\n## Action\n\nReusable guidance." "Source: user-provided example; verification: not independently run."
```

### Fixed JSON request boundary

For reconciliation request JSON containing backticks, dollar signs, quotes, or newlines, follow the
four-step procedure in AGENTS.md §8 "String-only JSON boundary". The preferred source method is a
TypeScript builder script (`bun <builder>.ts > <source>`) that avoids shell interpretation entirely.
After the source file is ready, run this exact pipe with the literal paths:

```text
cat <absolute-request-source-path> | bun <agents-root>/scripts/write-json.ts <absolute-json-output-path>
```

The writer receives exactly one absolute output-path argument under the actual OS temporary
directory, parses and formats JSON before writing, and rejects malformed, relative, or
out-of-directory paths. Never use a shell variable, command substitution, heredoc, inline writer,
Python, object-valued string payload, or `JSON.stringify(request)`. Encode a Markdown backtick as
`\\u0060`. Encode a dollar sign as `\\u0024`. Never swap the two codes, and never leave either
character raw.

### Reconciliation schema and dispositions

Run reconciliation with one absolute JSON request path:

```text
bun <agents-root>/scripts/knowledge-base.ts reconcile <private-kb-root> <absolute-reconciliation-request-path>
```

The request is a `ReconciliationPlan`, not the single-concept capture arguments. Its required
top-level fields are `canonicalPath` (a string naming one operation path), `links` (an array, which
may be empty), and non-empty `operations` (an array). Each operation contains `disposition`,
`relativePath`, `metadata`, `body`, and `evidence`. Declare a link only when both endpoints are
operations and the source body contains the required relative Markdown link marker. Use the JSON
example below, the fixed writer pipe, and the exact command above as one end-to-end contract.

The request is the `ReconciliationPlan` contract: required top-level `canonicalPath` (one operation
path), `links` (possibly empty; endpoints and body link markers must match), and non-empty
`operations`. Each operation has nonblank `body`, `disposition`, `evidence`, OKF `metadata`, and a
valid `relativePath`. The runtime rejects duplicate paths, invalid create/update preconditions, more
than one canonical owner, missing link endpoints, and missing body markers; it cannot decide
semantic equivalence for the caller.

The parser's typed fields remain explicit: `canonicalPath` is a `string`, `links` is an `array`
whose `from` and `to` values are operation paths, and each operation's `metadata` contains `type`,
`title`, `description`, and `tags`. A declared body link uses the exact marker
`](<to-relativePath>)`.

**Relative link calculation:** Strip the filename from `from`, keep the directory prefix. Then strip
the common directory prefix shared between the `from` directory and the `to` path. Prepend `../` for
each remaining directory level in the `from` path after the common prefix, then append the remaining
`to` path. Three concrete examples:

- Same directory: `from` = `idx/sub/A.md`, `to` = `idx/sub/B.md` → `](B.md)`. For adjacent subjects,
  go up one level from the source subject, then enter the target subject: `from` = `idx/sub1/A.md`,
  `to` = `idx/sub2/B.md` → `](../sub2/B.md)`.
- Two levels up: `from` = `idx/sub1/sub2/A.md`, `to` = `idx/sub3/B.md` → `](../../sub3/B.md)`
- Two levels up, other names: `from` = `idx/a/b/X.md`, `to` = `idx/c/Y.md` → `](../../c/Y.md)`

Count the folders from the `from` file up to the shared folder.

One folder below the shared folder: write one `../`. Example: `idx/sub1/A.md` to `idx/sub2/B.md` is
`](../sub2/B.md)`.

Two folders below the shared folder: write `../../`.

Never write the shared folder name itself.

The `shared/` scope follows the same rule: `from` = `idx/sub/A.md`, `to` = `shared/team/B.md` →
`](../../shared/team/B.md)`. The writer's string-only fields include `content` and `write`; the
runtime reads the materialized request with `readText` and the implementation contract is
`utils/knowledge-base.ts`.

For a completed AIDX `plan`, use the plan importer rather than reconstructing the concept body. The
configured root may be `~/Library/Application Support/agent-knowledge-base` or
`${XDG_DATA_HOME:-~/.local/share}/agent-knowledge-base`. Request files use the actual `os.tmpdir()`;
never guess `/tmp` or `/private/tmp`.

The plan importer parses YAML frontmatter with `gray-matter`. Its `repo_search_index` frontmatter
value names the private-KB destination scope. A request must use the one exact
`<absolute-json-output-path>` and the owning `write-json.ts` writer; an empty link list is the
literal `[]`.

### Completed-plan distillation and its retirement manifest

Distillation is this skill's end of the AIDX lifecycle: `import-plan` carries one completed plan,
the `capture` route carries each distilled lesson, and `reconcile` carries the session task log's
residue. Every distillation runs before any artifact retires, and each retired file carries one
manifest row naming its source, destination, sha256, reason, and replacing route. The knowledge base
never retires a plan itself and never imports a pending plan; retirement belongs to the route that
owns the artifact.

The generic request shape is:

```json
{
  "canonicalPath": "<kb-scope-or-shared>/<subject-a>/<concept-a>.md",
  "links": [
    {
      "from": "<kb-scope-or-shared>/<subject-a>/<concept-a>.md",
      "to": "<kb-scope-or-shared>/<subject-b>/<concept-b>.md"
    }
  ],
  "operations": [
    {
      "disposition": "new-primary",
      "relativePath": "<kb-scope-or-shared>/<subject-a>/<concept-a>.md",
      "metadata": {
        "type": "<pattern|lesson|incident|reference|plan|preference|practice>",
        "title": "<concise title>",
        "description": "<one-line description for search discoverability>",
        "tags": ["<tag-one>", "<tag-two>"]
      },
      "body": "## Context\n\n<observed-situation>\n\n## Action\n\n<durable-fix>\n\n## Evidence\n\n- Source: <factual-source-path-or-event>\n- Verification: <observed-test-command-or-state>\n- Related concept: [Related concept](<kb-scope-or-shared>/<subject-b>/<concept-b>.md).",
      "evidence": "<factual-capture-evidence-one-sentence>"
    }
  ]
}
```

Every reconciliation request materializes through the one writer pipe:
`cat <absolute-request-source-path> | bun <agents-root>/scripts/write-json.ts <absolute-reconciliation-request-path>`.
The command arguments are `<private-kb-root>`, `<query>`, and
`<absolute-reconciliation-request-path>` as applicable, and the lifecycle owner is `reconcile`.

The path contracts remain explicit:

```text
<private-kb-root>/(<kb-scope>|shared)/<subject>/<concept>.md
```

```text
shared/organization/<concept>.md
shared/team/<concept>.md
<kb-scope>/<subject>/<concept>.md
```

Do not use `rg` as a private-KB authority, and do not use `/knowledge-base` or `/repo-search` to
bypass this skill's root/index ownership. Organization, team, and project records retain their
`ALWAYS`/`NEVER` precedence.

| Command or information | Arguments                                                  | When to use                                                  | Additional information                                                                                                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import-plan`          | `<relative-or-absolute-plan-path>`                         | A completed AIDX plan must become durable knowledge          | `bun <agents-root>/scripts/knowledge-base.ts import-plan <relative-or-absolute-plan-path>`; the importer preserves the source and returns a receipt. AIDX may remove the source afterward when its retirement rule and user scope authorize it. |
| `search`               | `<private-kb-root> <query>`                                | Retrieve validated concepts with a local repo-search receipt | `bun <agents-root>/scripts/knowledge-base.ts search "<private-kb-root>" "<query>"`; searches the configured KB root.                                                                                                                            |
| `related`              | `<private-kb-root> <query>`                                | Before a distillation decision                               | `bun <agents-root>/scripts/knowledge-base.ts related "<private-kb-root>" "<query>"`; choose one explicit disposition.                                                                                                                           |
| `reconcile`            | `<private-kb-root> <absolute-reconciliation-request-path>` | An approved multi-concept plan is complete                   | `bun <agents-root>/scripts/knowledge-base.ts reconcile "<private-kb-root>" "<absolute-reconciliation-request-path>"`; then guard every changed concept.                                                                                         |

### Search and batch retrieval

The `search` command runs `repoSearchDiscover` in private-KB local-only mode against the configured
KB root. It searches local KB files only. The script resolves results through validated OKF
concepts; the discovery envelope is an audit receipt only.

One command shape returns one receipt with one validated concept list:

```bash
bun <agents-root>/scripts/knowledge-base.ts search "<private-kb-root>" "<query>"
```

The receipt is the `data` of the shared CLI envelope and carries `concepts`, `discovery`, and
`kbInfo`. The `concepts` list is the answer; it is matched against validated local OKF files across
the private KB. The `discovery` envelope records the local repo-search attempt. Results are
deduplicated and ordered by title/description coverage.

For several independent terms use `search-batch` with the private-KB root and one to four distinct
queries.

A missing scope folder yields no local concepts; search never creates it, so the result is empty,
not an error and not a created folder.

Only a successful `new-primary` capture creates a scope folder.

### Admission, access, and usefulness judgment

Admission: capture, import-plan, and reconcile run admission judgment before writing concepts. A
rejected admission writes no concept or navigation index. Checks cover metadata, non-placeholder
body, source evidence, and deterministic discoverability. This deterministic structure and
provenance gate does not establish truth.

OKF Markdown remains the canonical knowledge content. SQLite is an append-only telemetry ledger, not
a content index. Admission and capture do not create or refresh a persistent content index. Only a
successful new-primary capture creates directories and navigation indexes; search and search-batch
never do.

search, related, search-batch, and read accept an optional --session-id and append access events.
Ordered search hits preserve the returned rank. Read and injection events carry the exact content
hash. Searches and reads without a session ID are unattributed. Search query text is capped and
pattern-redacted.

skill-discovered, skill-loaded, skill-invoked, and injection events carry session and resource
identifiers. log-event accepts these harness-neutral events plus application, session-outcome,
user-feedback, and ablation. Read, injection, skill-loaded, skill-invoked, and application events
carry the exact content hash. Harness adapters record observed lifecycle events through log-event
without storing raw chat or transcripts. A session-outcome event carries verifier and evidence
hashes but no resource identity.

Run judge-usefulness after selected sessions complete. Search, read, injection, skill discovery,
load, or invocation alone do not prove usefulness. Usefulness labels require explicit feedback,
observed application, verified outcome association, or an evidence-bound ablation. A successful
outcome is associated with a resource only when an application event exists in the same session; it
does not prove causality. Missing session events yield unknown; do not infer missing activity. Use
report to inspect ordered searches and access events for a session.

## 6. Output & Completion Contract

Success returns validated concepts or receipts with exact root/path/source evidence, updated private
KB navigation indexes when authorized, and protected Markdown validation. Plan import preserves the
source and returns one durable write receipt. A write is complete only after all preconditions, OKF
checks, link checks, index updates, and returned receipts pass.

Failure preserves existing knowledge and names the filesystem or request error, evidence conflict,
ownership ambiguity, rejected request, or compression/validation failure. A matching search result,
draft, or successful materialization alone does not prove semantic correctness.

## 7. Evaluation Anchors

- **Canonical:** A read-only search returns validated OKF concepts, staged discovery attempts, and a
  machine receipt; an approved reconciliation writes one canonical owner and updates indexes.
- **Boundary:** A stale index, unverified draft, raw chat, invalid metadata, conflicting fact, or
  ambiguous owner is not used as authoritative knowledge.
- **Challenge:** A backtick-rich multi-concept request passes through the fixed writer pipe,
  declares exactly one canonical owner, and uses `new-primary`/`update-existing`/`link-related`
  without duplicating rules.
- **Independent verifier:** OKF validators, index checks, writer/parser receipts, link/precondition
  checks, and protected-token finalization verify the durable result.
