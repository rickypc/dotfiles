---
name: repo-search
description: >-
  Use only when the requested result requires discovering or inspecting information in an identified
  repository or file tree: find or read its files, symbols, configuration, or usages; trace callers
  or dependencies; or explain its architecture from repository evidence. An approved root is
  explicit and is not limited to a git repository: a runtime root such as `<agents-root>`, a
  configuration tree, a documentation directory, and the plans folder are approved roots.
  Enumerating a directory is a first-class scenario: `read <root> <absolute-directory>` returns the
  listing, while `search` answers ranked symbols and never a listing. Do NOT use to explain a pasted
  snippet or draw a call graph from pasted code; the prompt already contains that material. Do NOT
  use when asked to change source, even if a file is named, or to assess an existing diff; those
  requests ask for implementation or review, not discovery. For Agent Skill or AGENTS.md work use
  skill-manager; for private knowledge-base records use knowledge-base.
argument-hint: <root> <query...> | read <root> <target> [query...] | inspect <root> <jsonl-path>
capabilities:
  [
    "Script-owned transport probe (MCP stdio primary via the SDK, CLI second; REPO_SEARCH_TRANSPORT_FORCE overrides)",
    One unified JSON response contract on every route,
    Deterministic three-verb caller grammar,
    Compact default output (top 8 results,
    one-line details,
    strategy-code attempts; --verbose restores the full envelope),
    Backend-store redaction (<backend-store>),
    Content-based binary gate plus eighteen-row binary router,
    Ranked identifier-aware staged fallback with excludes,
    an 8-file budget,
    and a spill file,
  ]
---

# Repo Search

Use this skill for every repository, file-tree, or binary discovery question. An approved root is
explicit and is never inferred, and it is not limited to a git repository. repo-search owns the
wrapper, the response contract, the binary gate, and the router. `/knowledge-base` owns durable
private-KB records; `/skill-manager` owns this package's lifecycle.

## 1. Role & Scope

- **Role:** One deterministic wrapper script that answers repository, file-tree, and binary-content
  questions with evidence and receipts.
- **Trigger:** Mandatory caller-facing route for every repository or file-tree discovery request,
  including locating a single named file; callers must not decide to skip it.
- **Boundary:** Discover and analyze only; this skill never edits source files and never owns
  durable private-KB records. Route implementation to the owning skill.

## 2. Usage

```text
/repo-search search <approved-root> <query...> # one query through the whole pipeline
/repo-search read <approved-root> <file-or-URL-or-PID-or-process-or-symbol> [query...]
/repo-search inspect <approved-root> <jsonl-request-path> # batch independent indexed reads
```

The wrapper is `bun <agents-root>/scripts/repo-search/index.ts` with the same three verbs; the bare
two-argument form is an alias for `search`; the script executes every backend operation itself and
prints exactly one JSON envelope - the caller never runs a backend command, decodes a raw backend
table, or repeats a backend call. `inspect` request files must live under the operating-system
temporary directory. The unified response is the `data` of the shared CLI envelope (`ok`, `command`,
`data`, `diagnostics`, `exitCode`); read `status` and `results` from `data`.

Scenario request/response patterns - the supported discovery scenarios with the exact wrapper
command, the envelope fields each scenario answers through, and how each scenario is tested - live
in [usage-patterns.md](references/usage-patterns.md).

`read` classifies each target and names the shape it took in the receipt. The shape table - a
working-tree file or line range, an exact directory listing, a dotted qualified name, and the binary
router's URL, PID, and process targets - and the verification recipe for a just-edited file live in
[command-catalog.md](references/command-catalog.md).

## 3. Immutable Operational Rules

- **Script-owned transport:** The script probes the transports once per run: the MCP stdio transport
  is the primary route (official SDK client first, built-in stdio client second), the CLI transport
  is the second route, and the staged local search answers when no transport works;
  `REPO_SEARCH_TRANSPORT_FORCE` restricts the probe deterministically (`mcp`, `cli`, or `none`).
  Every backend child process is spawned with its working directory pinned to the backend's own
  cache root, so the caller's workspace cwd can no longer break the backend's runtime-settings load.
  The caller never chooses, bans, or hand-runs a transport, and never claims the backend is
  unavailable without the script's transport receipt. The pin fixes cache resolution, not the
  caller's write boundary: a caller workspace that cannot write the backend cache root still breaks
  the backend's runtime-settings load. Run the wrapper where the cache root lies inside the writable
  workspace, or recover a nested workspace by granting the backend's canonical cache directory to
  the session sandbox as an explicit additional writable root. Never recover this failure by
  relocating the cache, reading the backend store, or restarting the daemon. On harnesses that
  register the codebase-memory-mcp MCP server, its tools are the indexed route, and `cbm-daemon.log`
  proves daemon health before any reinstall attempt.
- **Backend-store isolation:** Callers never access the backend storage; the backend binary owns it
  and every path inside it is redacted to `<backend-store>` in all wrapper output. A cache-private
  or sandbox denial is a transport failure - never an empty result and never backend
  unavailability - and stays inside the envelope's transport receipt.
- **Wrapper-only:** Never invoke the underlying engine directly, including the backend CLI, a
  hand-spawned MCP server, or the `codebase-memory-mcp` MCP tools a harness registers for this
  backend: those tools are this wrapper's transport, not a caller route, and only the wrapper emits
  the unified receipt, the freshness caveat, and the store redaction. An agent that holds those
  tools still routes every indexed question through these three verbs. Do not use `find`, `rg`,
  `grep`, shell globs, directory dumping, or ad-hoc reads as a caller-side substitute for the
  wrapper. Use snippets and ranges already returned by `search`. When more context is needed, call
  `/repo-search read <approved-root> <absolute-file[:start-end]|absolute-directory|qualified-symbol>`.
  In short, never use direct file reads, globs, or `ls`. Do not repeat a search or read for the same
  returned range.
- **Approved root:** The approved root is explicit and never inferred, and every file target must
  stay under it. A runtime root such as `<agents-root>` or the plans folder is an approved root
  exactly like a repository root; a name containing "repository" never narrows it.
- **Directory enumeration:** `read` on an exact absolute directory path returns the directory
  listing with one entry per result, a `read:directory` receipt, and a truncation caveat when the
  entry budget cuts the listing. `search` answers ranked symbols and never a listing, so it is not
  an enumeration route.
- **Working-tree verification:** After an authorized edit, verify it through this wrapper rather
  than `cat`, `sed`, `head`, `tail`, `grep`, or a whole-file dump:
  `/repo-search read <approved-root> <absolute-file>:<start>-<end>`. An indexed answer is a snapshot
  candidate, so only a working-tree read proves what the file says now.
- **Multi-repository coverage:** When a request names or links to a bounded set of repositories,
  enumerate the full repository inventory from that source before searching; run one wrapper search
  per repository root and return one status for every root, retaining one receipt for each. A
  parent-root search, one matching repository, or the first empty result does not establish coverage
  for the set.
- **Dependency and vulnerability scope:** Search every root for the exact package and advisory
  identifiers and relevant distribution names. Inspect direct and transitive dependencies through
  manifests, lockfiles, Dockerfiles, and base-image package sources; include build definitions and
  bundled or vendored artifacts. Absence from an application manifest alone does not clear a
  packaged image. Route located binary candidates through the binary workflow; mark unavailable
  artifact evidence unverified.
- **Index discipline:** A git root whose HEAD commit or changed or untracked files are newer than
  `reliability.indexedAt` is stale, and the wrapper refreshes it with one asynchronous full index
  job capped at 20 seconds before `search` or `read` answers; mode `fast` is never used. If no index
  exists, `search` creates the first full index with that same job, and when the job fails or times
  out it reports the `reliability.fallbackReason` caveat and answers from the old index or the local
  fallback. `read` creates an index when no matching index exists and refreshes a stale one, the
  wrapper never runs `allow-root` and reports its command text when a root is refused, and
  `reliability.refreshed` and `reliability.fallbackReason` are always present. `inspect` requires a
  ready matching index; otherwise it returns an error receipt without indexing. When a symbol `read`
  creates an index, run `re-check status` and `retry the requested read once`. Treat every indexed
  path or symbol result as a candidate from the index snapshot, not proof of current working-tree
  contents. When an answer depends on current file contents, verify the relevant range with a
  bounded working-tree read and report any index-freshness caveat.
- **Query pipeline:** Every ready-index search makes one `search_graph` call with the query and
  `limit` 8, and the backend ranks the rows by BM25. The request is
  `search_code --mode full --pattern <query> --project <project>` with the default 10-line excerpt.
  Keep the backend rank order with no identity-field filter, and map each row to a `symbol` result,
  or to a `section` result when the row label is `Section`, with `path:line` in `results[].location`
  and the rank in `results[].detail`. Report the snippet with any stale-index caveat. Use `read`
  only for more lines or current working-tree context. Only when the graph answers nothing, run one
  compact `search_code` call with `limit` 8. Trace connections only when the query names two symbols
  whose names both match a returned row. Trace connections when two symbols are named. Use staged
  fallback only when indexed discovery finds nothing. It is ranked and identifier-aware: split the
  query on camelCase, snake_case, and kebab-case into unique lowercase tokens of three or more
  characters, run one case-insensitive `rg` per token, score each file as the sum of 1 over the
  number of files that match each token plus 2 for each token in its file name, and return the top 8
  files with the best line of each; when no token matches content, answer from file names. Record
  each token call as the receipt `rg-token:<token>`; never repeat a listed attempt.
- **Fallback sweep scope and budgets:** The default staged sweep keeps `--hidden`, respects ignore
  files, and excludes `coverage/`, `dist/`, and `build/` alongside `.git/` and `node_modules/`; the
  `--raw` search flag restores the unfiltered ignore-transparent sweep when a truly unfiltered
  search is required. Fallback results are budgeted to at most 8 files with 200-character details;
  when budgets cut output, the full output spills to one operating-system temporary file carried in
  `reliability.spillFile`. The default output keeps at most 8 results, cuts each detail to one line
  of 160 characters, and names the omitted count in `reliability.caveats`; `--verbose` returns the
  full envelope.
- **Binary rules:** The content gate classifies every located candidate by bytes. It is never
  extension-only. A NUL byte, or invalid UTF-8 plus magic bytes, identifies a binary candidate. Use
  `file` mime as corroboration. Apply this rule: classify always, decode as needed. The
  [binary router](references/binary-router.md) owns its eighteen route rows and check-then-install
  steps for missing tools. Its extraction must work on a copy in the operating-system temporary
  directory without creating ephemeral project indexes. It also owns receipt strategies:
  `binary-gate:classify`, `binary-tool-check`, `binary-tool-install`, and `binary-route:*`. An
  attempt to install a missing routed tool uses the `binary-tool-install` receipt strategy. The
  website and running-app rows fire only on an explicitly provided target. Probe backend transports;
  never hand-run the `codebase-memory-mcp` binary.

## 4. Input & Context Schema

- **Required:** One approved absolute root and one of: a query string for `search`; a target for
  `read` - an absolute file with an optional `:start` or `:start-end` range, a dotted qualified
  name, a URL, a PID, or an exact process name - plus optional binary queries; one JSONL request
  path for `inspect` on a root with a ready matching index.
- **Optional:** Known subsystem boundaries, prior receipts, or one bounded batch of independent
  reads through `inspect`. Duplicate normalized queries are rejected.
- **Unknowns:** Report missing indexes, denied transports, and empty results with their caveats. The
  rule is to never guess paths, never guess symbols, never guess causes, and never guess completion.

## 5. Ordered Execution Chain

```text
request -> enumerate approved root(s) when a bounded set is named
        -> run one wrapper command per root -> read every JSON envelope
        -> report one evidence-backed status per expected root -> stop
```

1. **Intake:** Confirm the approved root or enumerate every expected root from the supplied bounded
   source. For a multi-root question, issue one wrapper search per root; do not search only the
   parent or stop after a match. `read` classifies the target deterministically: URL, PID, file,
   dotted symbol, process name.
2. **Read every envelope:** Each envelope states what happened (`status`), how it ran (`transport`,
   `source`), where the information was found (`results[].location`, and `results[].slot` for the
   staged-fallback keyword slots), how reliable it is (`reliability.indexedAt`,
   `reliability.caveats`, `reliability.spillFile` when budgets spilled the full output), every
   executed or skipped attempt as a strategy code with a compact status (`attempts`; `--verbose`
   restores the command strings), and the suggested next step (`next`). For dependency questions,
   also inspect manifests, lockfiles, build files, Dockerfiles, base-image packages, and bundled
   artifacts.
3. **Answer:** Report one evidence-backed status for every expected root. Treat missing roots as
   unverified; mark failed or uninspected roots and artifacts unverified. An empty result in one
   root does not clear another; when an envelope is empty, follow `next` or stop - never guess.

## 6. Output & Completion Contract

- **Script contract:** one unified JSON response contract with the same schema on every route -
  `{ok, status, transport, source, query, results, reliability, attempts, next}` - whatever the
  transport; binary evidence flows through the same unified contract with `source: "binary"`.
  Attempts condense to a strategy code plus a compact status such as `not-found (EXIT:1)`; the table
  below is the 1:1 lookup, and `--verbose` restores the full command strings.

  | Strategy code            | Command it represents                                                                                      | When it appears                                  | Additional information                                                             |
  | ------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------- |
  | `transport-probe`        | `list_projects` over MCP stdio (SDK first, built-in second) or CLI                                         | first attempt of every run                       | the probe itself is the availability receipt                                       |
  | `resolve-index`          | `list_projects` plus explicit indexed-root resolution                                                      | indexed routes                                   | a miss yields the staged fallback, never a guessed index                           |
  | `index-status`           | `index_status <project>`                                                                                   | indexed routes                                   | readiness gates graph, code, and symbol work                                       |
  | `search-graph`           | `search_graph <project> --query <query> --limit 8`                                                         | graph stage, every ready-index search            | BM25 rank order with no identity filter; `Section` rows become `section` results   |
  | `search-code`            | `search_code <project> <query> --limit 8`                                                                  | code search stage                                | runs only when the graph answered nothing; compact rows                            |
  | `connect:<direction>`    | `trace_path <symbol> --direction <inbound\|outbound>`                                                      | two-symbol queries                               | depth one, both directions                                                         |
  | `index-repository`       | `index_repository <root> --mode full`                                                                      | `read` without a ready index                     | `search` refreshes through its own capped index job                                |
  | `rg-literal`             | `rg --fixed-strings <query> <root>`                                                                        | listed as skipped when an indexed search answers | never runs in the ranked fallback                                                  |
  | `rg-literal-ignore-case` | `rg --fixed-strings --ignore-case <query> <root>`                                                          | listed as skipped when an indexed search answers | never runs in the ranked fallback                                                  |
  | `rg-token:<token>`       | `rg --fixed-strings --ignore-case --max-count 1 <token> <root>`                                            | ranked staged fallback, one per identifier token | files are ranked by token rarity and file-name match                               |
  | `rg-files`               | `rg --files <root>`                                                                                        | staged fallback, last                            | file-name matches only                                                             |
  | `read:file`              | direct bounded text read                                                                                   | `read` on an absolute file                       | `:start` / `:start-end` ranges honored                                             |
  | `read:directory`         | one working-tree `readdir` of the exact directory path                                                     | `read` on an absolute directory                  | one result per entry with its kind, size, and mtime; a caveat names any truncation |
  | `read:symbol`            | `get_code_snippet <qualified-name>`                                                                        | `read` on a dotted qualified name                | requires a ready matching index                                                    |
  | `inspect:<operation>`    | `get_architecture`, `get_graph_schema`, `search_graph`, `search_code`, `get_code_snippet`, or `trace_path` | `inspect` verb                                   | one receipt per declared operation                                                 |
  | `binary-gate:classify`   | content-based byte classification                                                                          | located binary candidates                        | never extension-only                                                               |
  | `binary-tool-check`      | `command -v <executable>`                                                                                  | a routed tool is missing                         | check-then-install, once                                                           |
  | `binary-tool-install`    | the row's install command                                                                                  | after a failed tool check                        | owned by the binary router                                                         |
  | `binary-route:<route>`   | the matched router row's extraction commands                                                               | routed binary targets                            | see the binary router reference                                                    |
- **Success:** Answer with these four fields:

  ```text
  Finding: [Evidence-backed answer]
  Evidence: [Locations from results[], with file and line references]
  Search status: [FOUND / EMPTY / ERROR, with the transport and source tokens]
  Uncertainty: [Remaining caveat from reliability, or none]
  ```

  Report one status per expected root; roots without a successful scoped search stay unverified.

- **Failure:** Name the failing stage, the envelope status, and the exact receipt; hand
  implementation or skill-package changes to the owning skill and never claim a root cause from a
  partial envelope.

## 7. Evaluation Anchors

- **Canonical:** A search returns one envelope with located results and reliability; a read returns
  one fragment, snippet, or binary receipt; an inspect returns one receipt per declared read.
- **Boundary:** A guessed root, a repeated attempt, a direct backend invocation, an unredacted
  storage path, a denial read as emptiness, or an answer without the envelope is a stop, not a
  result. A no-transport answer that still carries the envelope and states its cause in
  `reliability.caveats` is a sanctioned result, not a stop; the stop is the answer given without the
  envelope.
- **Challenge:** When the first index job fails or times out the search still answers from the
  staged fallback, hidden-file-aware and without an index; with no transport at all the envelope
  says so in `reliability.caveats` instead of failing silently.
- **Independent verifier:** Wrapper receipts, the frozen matrix in `evals/`, envelope schema checks,
  and the validation chain verify the contract.
