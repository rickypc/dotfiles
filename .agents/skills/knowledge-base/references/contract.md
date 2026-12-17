# Knowledge base contract

The full rules, command shapes, request formats and lifecycle of the private knowledge base, kept in
one place for lookup. `SKILL.md` carries the short form.

## 3. Immutable Operational Rules

- Use the configured KB root and its scope names as authoritative. Keep retrieval read-only; **Never
  store raw chat**, secrets, speculation, or logs.
- Concept paths match `^(<kb-scope>|shared)/<subject>/<concept>\.md$`. Every root and subject
  directory has `index.md`; every concept has required frontmatter `type`, `title`, `description`,
  and `tags` plus source and verification evidence.
- Private-KB discovery uses the record verbs (`search`, `read`, `related`) against the configured
  private-KB root. The file verbs keep their default behavior and never read the private-KB root as
  a file tree.
- Do not create a new concept when an existing matching concept can be safely updated. When two
  concepts cover one lesson, merge them into the better one and `move` the other to the trash with
  the reason. Ambiguous ownership is a user decision.
- Use the owning command and the required absolute temporary request-file transport for writes. Only
  a `new-primary` capture may create a missing scope folder; `writeText` recursively creates missing
  concept, subject, scope, and root directories. For `new-primary`, capture recursively creates
  missing concept, subject, scope, and root directories; it writes the concept and all three
  index.md files.
- For a concept update, guard each changed Markdown source with `md-guard` `guard` (no-edit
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
   current candidates. The record verbs read the configured KB root.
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
5. **Guard and verify:** For no-edit validation run `md-guard` `guard`. For changed Markdown run
   these steps in this order: first `begin`, then edit, then `finalize`. Then validate OKF and
   indexes, and return receipts. If evidence or authority fails, preserve the existing KB and stop.

### Single-concept capture command

Use this exact command shape for one new concept:

```text
bun <agents-root>/scripts/knowledge-base/index.ts capture <private-kb-root> <concept-relative-path> <metadata-json> <body> <evidence>
```

`<concept-relative-path>` is `<kb-scope-or-shared>/<subject>/<concept>.md`. `<metadata-json>` must
be one valid JSON object with type, title, description, and tags; `<body>` and `<evidence>` are
separate positional arguments. Metadata JSON, body, and evidence are separate positional arguments
and must each be passed as one shell argument. Capture does not take a request-file path and does
not use `write-json.ts`. Quote each argument for the caller's shell.

Only a successful `new-primary` capture creates a scope folder.

Example:

```text
bun <agents-root>/scripts/knowledge-base/index.ts capture "<private-kb-root>" "<kb-scope>/<subject>/<concept>.md" '{"type":"reference","title":"Example","description":"One-line summary","tags":["example"]}' "## Context\n\nObserved situation.\n\n## Action\n\nReusable guidance." "Source: user-provided example; verification: not independently run."
```

### Fixed JSON request boundary

For reconciliation request JSON, use the one-shot writer described in `json-boundary.md`: a quoted
heredoc into `bun <agents-root>/scripts/knowledge-base/write-json.ts <absolute-json-output-path>`.
The writer reads stdin, repairs only meaning-safe slips, prints the line and column of any other
error without writing, and writes only inside the operating-system temporary directory. Run the
owning command in a separate call with the same output path.

### Reconciliation schema and dispositions

Run reconciliation with one absolute JSON request path:

```text
bun <agents-root>/scripts/knowledge-base/index.ts reconcile <private-kb-root> <absolute-reconciliation-request-path>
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
`utils/knowledge-base/index.ts`.

The configured root may be `~/Library/Application Support/agent-knowledge-base` or
`${XDG_DATA_HOME:-~/.local/share}/agent-knowledge-base`. Request files use the actual `os.tmpdir()`;
never guess `/tmp` or `/private/tmp`.

A request must use the one exact `<absolute-json-output-path>` and the owning `write-json.ts`
writer; an empty link list is the literal `[]`.

### Completed-plan distillation and its retirement manifest

Distillation is this skill's end of the AIDX lifecycle: `distill-plan` prints the material of one
completed plan, `capture` writes each distilled lesson, and `reconcile` writes the session task
log's residue. Every distillation runs before any artifact retires, and each retired file carries
one manifest row naming its source, destination, sha256 and reason. The plan text is never stored,
only the lessons. The knowledge base never retires a plan itself and never distills a pending plan;
retirement belongs to the route that owns the artifact. The generic request shape is:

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
`bun <agents-root>/scripts/knowledge-base/write-json.ts <absolute-reconciliation-request-path>` with
the request as a quoted heredoc. The command arguments are `<private-kb-root>`, `<query>`, and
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

Do not use `rg` as a private-KB authority, and do not use the file verbs to bypass this skill's
root/index ownership. Organization, team, and project records retain their `ALWAYS`/`NEVER`
precedence.

| Command or information | Arguments                                                  | When to use                                 | Additional information                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `distill-plan`         | `<absolute-plan-path>`                                     | A completed AIDX plan holds lessons to keep | `bun <agents-root>/scripts/knowledge-base/index.ts distill-plan <absolute-plan-path>`; prints the decisions, deviations and method, writes nothing.           |
| `search`               | `<private-kb-root> <query>`                                | Retrieve validated concepts with a receipt  | `bun <agents-root>/scripts/knowledge-base/index.ts search "<private-kb-root>" "<query>"`; searches the configured KB root.                                    |
| `related`              | `<private-kb-root> <query>`                                | Before a distillation decision              | `bun <agents-root>/scripts/knowledge-base/index.ts related "<private-kb-root>" "<query>"`; choose one explicit disposition.                                   |
| `reconcile`            | `<private-kb-root> <absolute-reconciliation-request-path>` | An approved multi-concept plan is complete  | `bun <agents-root>/scripts/knowledge-base/index.ts reconcile "<private-kb-root>" "<absolute-reconciliation-request-path>"`; then guard every changed concept. |

### Search and batch retrieval

The `search` command matches the validated OKF concepts of the configured KB root and answers with
at most three of them, taken from the project scope and `shared` only, project first. The project
scope is `--project <scope>`; without it the scope is the project root path with dashes, found by
walking up from the working directory to the nearest `.git` or `package.json` (run `scope <kb-root>`
to print it). `capture` and `reconcile` accept only `shared` and that scope. Each concept shows its
title, path, description and one highlight line, and the answer says how many more matched. It
carries no discovery payload and no bodies. One command shape returns one short answer:

```bash
bun <agents-root>/scripts/knowledge-base/index.ts search "<private-kb-root>" "<query>"
```

To read one full body, run `read <private-kb-root> <concept-relative-path>`; it logs the exact
content revision accessed. `--format json` prints the structured answer: `concepts`, `more`,
`query`, `scopes` and `total`. For several independent terms use `search-batch` with the private-KB
root and one to four distinct queries; it keeps the older receipt with `concepts`, `discovery` and
`kbInfo`. `search` and `search-batch` return no local concepts for a missing scope folder; they
neither error, create it, nor fall back to another scope, even before capture.

### Admission, access, and usefulness judgment

Admission: capture and reconcile run admission judgment before writing concepts. A rejected
admission writes no concept or navigation index. Checks cover metadata, non-placeholder body, source
evidence, and deterministic discoverability. This deterministic structure and provenance gate does
not establish truth.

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
