# knowledge-base command catalog

## Appendix A: knowledge-base command catalog

The caller-facing wrapper is `bun <agents-root>/scripts/knowledge-base/index.ts` with three verbs;
the bare two-argument form is an alias for `find`. The script executes every backend operation
itself - transport probe, index resolution, searches, reads, and binary routing - and prints one
unified JSON response contract on every route.

```bash
bun <agents-root>/scripts/knowledge-base/index.ts [find] "<approved-root>" "<query...>"
bun <agents-root>/scripts/knowledge-base/index.ts open "<approved-root>" "<file-or-URL-or-PID-or-process-or-symbol>" ["<query...>"]
bun <agents-root>/scripts/knowledge-base/index.ts inspect "<approved-root>" "<absolute-jsonl-request-path-under-os-tempdir>"
```

| Command   | Arguments                             | When to use                                                                                       | Additional information                                                                                                                                                                                                                                                          |
| --------- | ------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `find`    | `<approved-root> <query...>`          | Any code, symbol, call-path, architecture, connection, Markdown section, or literal-text question | One BM25 graph search with `limit` 8, one compact code search when the graph is empty, connection traces for two named symbols, the binary content gate, then the ranked staged fallback; the default output keeps at most 8 results and `--verbose` returns the full envelope. |
| `open`    | `<approved-root> <target> [query...]` | One file fragment, symbol snippet, URL, PID, or process target                                    | Classifies the target by content and shape; binary targets route through the eighteen-row binary router.                                                                                                                                                                        |
| `inspect` | `<approved-root> <jsonl-path>`        | Several independent indexed reads for one decision                                                | One readiness check, then every declared read concurrently; the inspect route never indexes.                                                                                                                                                                                    |

The `open` target shapes, in the order the wrapper classifies them:

| Target                                             | Receipt          | Notes                                                                                                                                                                    |
| -------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<absolute-file>` or `<absolute-file>:<start-end>` | `read:file`      | Current working-tree lines, numbered; the receipt states the returned range and the file's total line count, so a just-edited file is verified without a whole-file dump |
| `<absolute-directory>`                             | `read:directory` | One result per entry with kind, size, and mtime; the only enumeration route, because `find` never answers a listing                                                      |
| `<dotted.qualified.name>`                          | `read:symbol`    | The indexed snippet; needs a ready index, so the wrapper can create or refresh one and the read is retried once after readiness                                          |
| `<url>`, `<pid>`, or an exact process name         | binary router    | Routed extraction of a binary, bundle, archive, or capture; a binary or bundle-shaped file target routes the same way                                                    |

Every envelope carries `ok`, `status`, `transport`, `source`, `query`, `results`, `reliability`,
`attempts`, and `next` with the same schema regardless of transport. Backend storage paths are
redacted as `<backend-store>`; never access the backend storage directly. A cache-private or sandbox
denial is a transport failure, never an empty result.

Inspection JSONL operations:

```jsonl
{"operation":"architecture","path":"<directory-prefix>"}
{"operation":"schema"}
{"operation":"search-graph","namePattern":"<regular-expression>","label":"<graph-label>","limit":<positive-integer>}
{"operation":"snippet","qualifiedName":"<qualified-name>"}
{"operation":"trace","qualifiedName":"<qualified-name>","direction":"<inbound-or-outbound>","depth":<positive-integer>}
{"operation":"search-code","pattern":"<literal-pattern>","limit":<positive-integer>}
```

`OKF` means Open Knowledge Format: the Markdown/frontmatter representation and indexing convention
used by the private KB. It describes how knowledge is represented, not what the knowledge is about.
The private-KB root is independent of `<agents-root>` and cannot be selected or overridden by a
project runtime.
