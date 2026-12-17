/**
 * The request-file boundary for scripts that take one JSON or JSONL request path.
 *
 * A request file is caller-authored content, so it is materialized through
 * `scripts/knowledge-base/write-json.ts` under the operating-system temporary directory and never accepted from a
 * workspace, a repository, or a guessed path. Both consumers of this predicate - the knowledge-base
 * wrapper's `inspect` verb and the patch-file `apply` verb - enforce it before reading anything.
 */

export const isTemporaryRequestPath = (requestPath: string, temporaryDirectory: string): boolean =>
  requestPath.startsWith(`${temporaryDirectory.replace(/\/+$/u, '')}/`);
