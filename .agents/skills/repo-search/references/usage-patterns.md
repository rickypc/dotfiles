# Repo Search Usage Patterns

Documented scenario patterns for the three-verb wrapper in [SKILL.md](../SKILL.md). Every row gives
the command shape, the envelope fields the scenario answers through, and how the scenario is tested.
The wrapper is `bun <agents-root>/scripts/repo-search/index.ts`; every route prints the one unified
JSON envelope in the `data` of the shared CLI envelope, so the response contract never changes
between scenarios.

## Scenario patterns

| Scenario                                       | Command pattern                                                                          | Envelope reading                                                                                                                                                                                | How it is tested                                                                                                                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path discovery when no index job completes     | `search <root> <literal>`                                                                | `source: "fallback"`, `results[].location` as `path:line`, ranked files with the best line each, `reliability.fallbackReason`                                                                   | Matrix `repo-search-path-only`; live: search a root whose index job is refused for a literal that exists                                                                    |
| Symbol, class, or attribute on an indexed root | `search <root> <name>`                                                                   | `source: "graph"`, BM25 rank order, `reliability.indexedAt`                                                                                                                                     | Matrix `repo-search-identity-fields`; live: search an indexed root for one function name                                                                                    |
| Connection between two symbols                 | `search <root> "<a> ... <b>"`                                                            | one `connection` result built from the depth-one inbound and outbound traces                                                                                                                    | Live: name two symbols that call each other; `engine.md` Search pipeline step 3                                                                                             |
| Code literal absent from symbol names          | `search <root> <literal>`                                                                | an empty graph answer, then one compact `search_code` call with `limit` 8; `source: "code"`                                                                                                     | Live: search an indexed root for a code literal absent from symbol names and file paths                                                                                     |
| Text fragment or range                         | `read <root> <file> [query...]` or an explicit line range                                | `source: "file"`, `location` is `path:start-end`                                                                                                                                                | Live: read a known file with and without a query (the fragment is unchanged), then read an explicit line range                                                              |
| Verify a just-edited file                      | `read <root> <absolute-file>:<start>-<end>`                                              | `source: "file"`, a `read:file` attempt whose detail states the returned range and the file's total line count                                                                                  | Live: edit one file, read back the edited range through the wrapper, and confirm the returned lines match the intended change without any `grep`, `cat`, or whole-file dump |
| Enumerate a directory                          | `read <root> <absolute-directory>`                                                       | `source: "file"`, one `file` result per entry with `location` as the entry path, a `read:directory` receipt, and a `reliability.caveats` truncation line when the entry budget cuts the listing | Live: read an exact directory path and confirm one result per entry; confirm `search <root> <directory topic>` answers ranked symbols instead of a listing                  |
| Symbol snippet                                 | `read <root> <dotted.qualified.name>`                                                    | `source: "symbol"`, snippet lines; indexes once when no index matches                                                                                                                           | Live: read a qualified name resolved from the indexed root                                                                                                                  |
| Binary content                                 | `read <root> <binary-file> [query...]`                                                   | `source: "binary"`, `binary-gate:classify` and `binary-route:*` receipts                                                                                                                        | Matrix `repo-search-binary-gate`; live: read one sqlite or asar file with a query                                                                                           |
| Several indexed reads for one decision         | `inspect <root> <jsonl>`                                                                 | one receipt per declared operation, in request order                                                                                                                                            | Live: declare `architecture`, `search-graph`, and `search-code` in one request file                                                                                         |
| Bounded multi-repository dependency sweep      | `search <root> <package-or-advisory>` per root                                           | one envelope/status per root; inspect manifests, locks, Dockerfiles, and bundled artifacts                                                                                                      | Matrix `repo-search-multi-root-each-root`, `repo-search-dependency-artifact-scope`; live: account for every expected root                                                   |
| Inspect with no matching index                 | `inspect <root> <jsonl>`                                                                 | `status: "error"`, a `resolve-index` attempt, and no operation results                                                                                                                          | Live: inspect an unindexed root and confirm that the wrapper returns an error without indexing                                                                              |
| Transport loss (backend down or denied)        | any verb                                                                                 | transport receipt in `attempts[0]`; the staged fallback answers or the caveat says no transport                                                                                                 | Matrix `repo-search-transport-receipt`; live: run once with `REPO_SEARCH_TRANSPORT_FORCE=none`                                                                              |
| Markdown section or document topic             | `search <root> <topic words>`                                                            | `source: "graph"`, `section` results with `path:start-end` in `results[].location`                                                                                                              | Live: search an indexed root for a heading phrase of a Markdown file                                                                                                        |
| Ranked identifier fallback                     | `search <root> "<word1> <word2> ..."` or an identifier such as `activateCreditCardOffer` | `rg-token:<token>` receipts and at most 8 files ranked by token rarity and file-name match, one best line each                                                                                  | Live: search an unindexed root for a camelCase identifier and confirm the ranked files                                                                                      |

## Reading the envelope

Enumeration is the one scenario `search` cannot serve: it answers ranked symbols, sections, and
files by relevance, never a directory listing. Call `read` on the exact absolute directory path
instead of reaching for `ls`, `find`, or a glob, and read the `read:directory` receipt as the proof
that the listing came from the working tree. An empty directory is a reported `status: "empty"`, not
a reason to fall back to a caller-side listing.

Verifying a change this session made is the one scenario that must not use the index at all: an
indexed answer is a snapshot candidate, so `read <root> <absolute-file>:<start>-<end>` against the
working tree is the acceptance evidence, and its `read:file` receipt states which lines of how many
were returned. The registered `codebase-memory-mcp` MCP tools are this wrapper's backend transport,
never a caller route: an agent holding them still routes every question through the three verbs so
the unified receipt, the freshness caveat, and the store redaction are never lost.

Answer through the same fields on every route: `status` (found, empty, error), `transport` and
`source` (how and where), `results[].location` and `results[].detail` (the located evidence and its
rank or best line), `reliability` (backend, `indexedAt`, `caveats`, and `spillFile` when the budgets
spilled the full output), `attempts` (every executed or skipped strategy as a strategy code with a
compact status - the SKILL.md table is the 1:1 strategy-to-command lookup, and `--verbose` restores
the full command strings), and `next`. A missing index, a denial, or an empty result is a reported
caveat - never a guess and never a reason to repeat a listed attempt.

For a bounded multi-repository sweep, use the supplied inventory as the expected-root list and run
the search independently against each root. An empty result applies only to that root. Missing,
failed, or uninspected roots remain unverified. For dependency exposure, include transitive and
packaged sources such as lockfiles, Dockerfiles, base-image packages, and relevant bundled
artifacts.

## Staged-fallback scope, budgets, and the raw escape

The default staged `rg` sweep keeps `--hidden`, respects ignore files, and excludes `coverage/`,
`dist/`, and `build/` alongside `!**/.git/**` and `!**/node_modules/**`, so build output and
coverage reports cannot bury real content. Fallback results are budgeted to at most 8 files with
200-character details; when budgets cut output, the full output spills to one operating-system
temporary file carried in `reliability.spillFile`. The default output keeps at most 8 results, cuts
each detail to one line of 160 characters, and names the omitted count in `reliability.caveats`;
`--verbose` returns the full envelope. When a truly unfiltered sweep is required, add the `--raw`
flag: it restores the `--hidden --no-ignore` pair and drops the preconfigured excludes, so dotfiles
and a parent repository's ignore rules cannot hide live content from an explicitly approved search.
