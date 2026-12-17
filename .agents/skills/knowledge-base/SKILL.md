---
name: knowledge-base
description: >-
  Use to look something up or save something, in code and files or in the private knowledge base.
  Code and files under a named tree: find where a symbol, setting or behavior lives (such as where
  a token is rotated or a config is set), who calls a function and what it calls, how modules
  connect, the architecture of a project, what an unknown binary or blob file is, what a running
  process or PID is, what a URL returns; open a fragment, list a directory, create or edit a file
  and read it back, move a path to the trash. Knowledge base: past decisions, lessons and
  precedents; save what a session learned so the next session knows; update a record or pick the
  canonical one when two overlap; keep the lessons of a finished plan before it retires. Not for
  diff reviews, writing new documents, compressing Markdown, skill lifecycle work (skill-manager),
  or planning and running plans (aidp, aidx).
argument-hint: >-
  <verb> <root> <query|target|request...> | find|open|list|inspect|edit|write|move|verify|search|read|related|capture|reconcile|distill-plan|validate
---

# Knowledge Base

One tool for code and context. The file verbs answer questions about a file tree and make checked
changes. The record verbs hold durable team knowledge as small Markdown records (OKF: Open Knowledge
Format). One script does the work: you never run a search, a listing or a backend command yourself,
and you never read a raw backend answer.

## 1. Role & Scope

- **Does:** answers questions about a file tree with evidence, makes file changes that can be
  checked, finds validated records, and captures, reconciles or imports new durable knowledge with a
  receipt.
- **Files:** any file or folder question or change inside one approved absolute root, including
  finding a single named file.
- **Records:** the configured private-KB root lives outside `<agents-root>` in the
  `agent-knowledge-base` folder of the platform's data directory. Its scope folders and `index.md`
  files are navigation.
- **Does not:** store raw chat, secrets, guesses or logs, own the session task log (that ledger
  closes first, then its distilled residue comes here), or change skills and instruction files (use
  `/skill-manager`).

## 2. Usage

Run `bun <agents-root>/scripts/knowledge-base/index.ts <verb> ...`; `--help` prints the contract.
Never read the script source to learn it. The answer is plain text; add `--format json` for the
machine-readable envelope. For a file verb the root is an absolute path and every target must stay
inside it. For a record verb the first argument is the private-KB root.

File verbs:

| Verb         | Example                              | What you get                                                       |
| ------------ | ------------------------------------ | ------------------------------------------------------------------ |
| `find`       | `find /repo retry logic`             | The 8 best matches, one line each, with a next step.               |
| `find --all` | `find /repo needle --all --page 2`   | Every literal match as `path:line:text`, 100 per page.             |
| `open`       | `open /repo /repo/src/a.ts:10-40`    | A file range, a symbol, a folder, a URL, a PID or a process.       |
| `list`       | `list /repo /repo/src`               | The entries of one folder.                                         |
| `inspect`    | `inspect /repo /tmp/reads.jsonl`     | Several independent indexed reads in one call.                     |
| `edit`       | `edit /repo -` (request on stdin)    | Changes an existing file and reads it back.                        |
| `write`      | `write /repo -` (request on stdin)   | Creates a new file and reads it back.                              |
| `move`       | `move /repo /repo/old.md superseded` | Moves the path to `~/.Trash` and logs a manifest row.              |
| `verify`     | `verify /repo`                       | Runs the final gate once; prints the exit code and the last lines. |

Record verbs:

| Verb           | Example                                                              | What you get                                                                                                 |
| -------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `scope`        | `scope "<kb-root>"`                                                  | The project scope for the working directory, and whether its folder exists.                                  |
| `search`       | `search "<kb-root>" retry policy`                                    | At most 3 records from the project scope and `shared`, each with title, path, description and one highlight. |
| `read`         | `read "<kb-root>" shared/team/retry.md`                              | One full record; the revision you read is logged.                                                            |
| `related`      | `related "<kb-root>" retry policy`                                   | Every matching record, for deeper recall.                                                                    |
| `search-batch` | `search-batch "<kb-root>" retry "queue"`                             | 1 to 4 distinct queries in one run.                                                                          |
| `capture`      | `capture "<kb-root>" <path> '<metadata-json>' "<body>" "<evidence>"` | Writes one new record and its indexes.                                                                       |
| `reconcile`    | `reconcile "<kb-root>" <request.json>`                               | Applies a planned set of records.                                                                            |
| `distill-plan` | `distill-plan <plan-path>`                                           | Prints the lessons material and the method for one completed plan; writes nothing.                           |
| `validate`     | `validate <concept-path>`                                            | Checks one record's structure.                                                                               |

The project scope is the project root path with dashes, for example `Users-example-Github-app` for
`/Users/example/Github/app`; it is not the folder name. Run `scope <kb-root>` from the project
folder to get it. `search`, `capture` and `reconcile` find the root by walking up from the working
directory to the nearest `.git` or `package.json`, so a subfolder gives the same scope;
`--project <scope>` overrides it. `capture` and `reconcile` refuse any scope except `shared` and the
project scope. A bare call with a root and a query runs `find`.

`edit` and `write` take their request on stdin with `-` and a quoted heredoc: one call, no temporary
file, and quotes, backticks, `$` and newlines stay as typed. The request is
`{"file": "/repo/a.ts", "edits": [{"old": "text now", "new": "text wanted"}]}`; an empty `old` on a
missing file creates it. `edit` refuses a missing file and `write` refuses an existing one. Request
files for `inspect` must live under the operating-system temporary directory.

```text
bun <agents-root>/scripts/knowledge-base/index.ts edit /repo - <<'JSON'
{"file": "/repo/a.ts", "edits": [{"old": "text now", "new": "text wanted"}]}
JSON
```

## 3. Immutable Operational Rules

- Use this tool for every file or folder question. Never run a search, a listing, a shell glob or a
  direct file read in its place, and never hand-run the code index or any backend command.
- The root is explicit. Never guess it and never leave it.
- Read every answer. The first line gives the status, the source and the transport. A denied
  transport is a failure to report, never an empty result.
- An indexed answer is a snapshot. To prove what a file says now, `open <root> <file>:<start>-<end>`;
  to prove an edit, open the range you changed. Never repeat a find or an open for a range you have.
- `edit` and `write` need one request; they never overwrite by mistake. `move` needs a reason.
  Nothing is ever deleted. `verify` runs `finalGate` from `aidx.json`, otherwise `bun run test`.
- Binary files are classified by their bytes, never by extension.
- For records, search first, narrow, and read one record only when its highlight matters. Retrieval
  is read-only. Never store raw chat, secrets or speculation.
- A record path is `<kb-scope>/<subject>/<concept>.md` or `shared/<subject>/<concept>.md`. Every
  record has `type`, `title`, `description` and `tags`, plus source and verification evidence.
- Do not create a record when one can be updated. When two records cover one lesson, keep the better
  one, fold in what the other adds, and `move` the other with the reason. Unclear ownership is the
  user's decision. See [what-to-store.md](references/what-to-store.md).
- For each lesson choose one disposition: `new-primary` (no record owns it), `update-existing` (one
  does) or `link-related` (a record only gives background). One owner per lesson.
- Write records only through the verbs above. Changed Markdown goes through the `md-guard` guard.
  JSON with quotes, backticks or dollar signs goes through the fixed writer; see
  [json-boundary.md](references/json-boundary.md).

## 4. Input & Context Schema

- **Required:** a verb, the root, and its argument: a query, a target, a request file, a reason, a
  record path or a plan path. A record write also needs one destination scope: a project scope or
  `shared`.
- **Optional:** `--verbose` for the full envelope, `--format json`, `--raw` for an unfiltered
  fallback sweep, `--all` and `--page` for `find`.
- **Unknown:** a missing index, a denied transport, an empty result, conflicting facts, invalid
  metadata, missing evidence or unclear ownership is reported or is a stop. Never guess a path, a
  symbol or a cause. A missing scope folder is created only by a `new-primary` capture.

## 5. Ordered Execution Chain

1. Pick the verb and the root. For several roots, plan one call per root.
2. Run the call and read the whole answer, including the caveats and the next step.
3. If more context is needed, `open` the exact range or `read` one record. If the answer is empty,
   follow `next` or stop.
4. Before a record write, search again for an existing owner and choose the disposition. Write
   through `capture` or `reconcile` and check every receipt.
5. After a file change, open the changed range back, then run `verify` once at the end. If evidence
   or authority fails, keep the existing records and stop.

## 6. Output & Completion Contract

Every file verb answers in one shape: a `status:` line first (`found`, `empty`, `done` or `failed`),
then labelled lines, then `next:` when there is a next step. A failure exits 1. A `find` answers:

```text
status: found (graph via mcp)
results:
1. retryOnce | src/net/retry.ts:12-30 | Function rank -17.02
caveats:
- The indexed snapshot may differ from the working tree.
next: open <root> <qualified-name> for one snippet
```

A record `search` answers with a header (the query and scopes), then each record as
`title | path | description` with its highlight, then how many more matched. A record write returns
its receipts: the admission result, the record path and the updated indexes.

Report the finding, the evidence with file and line, the search status with its transport, and any
remaining caveat. Report one status for every expected root. A change is done only when its
read-back matches and the final gate exits 0. Report only what a receipt proves.

## 7. Evaluation Anchors

- **Canonical:** a `find` answers with located results; an `open` returns the fragment; a write is
  read back; a record `search` returns at most three records with highlights.
- **Boundary:** a guessed root, a shell search, a repeated call, a denial read as emptiness, a
  change without a read-back, a body in a search answer, more than three hits, or a record written
  without evidence or while another record owns the lesson is a stop.
- **Challenge:** with no index the call still answers from the plain fallback and says so in the
  caveats; two records overlap, so the lesson is updated in its owner and linked from the other.

## 8. Where to read more

| You need                                                               | Read                                                |
| ---------------------------------------------------------------------- | --------------------------------------------------- |
| File rules, receipts, budgets and the response contract                | [files-contract.md](references/files-contract.md)   |
| Example calls for each situation and how each is tested                | [usage-patterns.md](references/usage-patterns.md)   |
| The target shapes of `open` and how to verify an edit                  | [command-catalog.md](references/command-catalog.md) |
| What to save, why, when to update or retire, and how to distill a plan | [what-to-store.md](references/what-to-store.md)     |
| Binary files, URLs, PIDs and processes                                 | [binary-router.md](references/binary-router.md)     |
| How the index, the fallback and the transports work                    | [engine.md](references/engine.md)                   |
| Every record rule, request format, admission and usefulness judgment   | [contract.md](references/contract.md)               |
| How to pass JSON with special characters                               | [json-boundary.md](references/json-boundary.md)     |
| How injected memory records are treated                                | [injected-memory.md](references/injected-memory.md) |
