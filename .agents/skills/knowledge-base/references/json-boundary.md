# String-only JSON boundary and temporary paths

### String-only JSON boundary

When a tool or script accepts a string containing JSON, pass a string, never an object. The built-in
write tool schema-rejects `{`-prefixed string content with `Expected string, got {...}` at
`["content"]` because it re-types JSON-shaped strings as objects during argument validation. Never
reuse the editor for JSON payloads; always use the shared TypeScript writer.

For backtick-, dollar-, quote-, or newline-rich JSON that must be written to disk, use the four-step
procedure below. Step 3 has one explicit recovery for an executor-denied stdout redirect; all other
unlisted workarounds remain prohibited. If both the normal path and its stated recovery fail, stop
and report the exact blocker.

1. **Obtain the output path.** Run standalone `mktemp` alone and use exactly the absolute path it
   prints; the writer rejects any output path outside `os.tmpdir()` and refuses relative or guessed
   paths.
2. **Build the JSON string in memory.** JSON is whitespace-insensitive; keep newlines inside string
   bodies as literal `\n` escapes, and encode Markdown backticks as `\u0060` and dollar signs as
   `\u0024` if they appear inside string bodies.
3. **Write the source file** by one of two methods, in priority order. **Method A (preferred):
   TypeScript builder.** Write a small `.ts` file to `os.tmpdir()` with the editor `write` tool; the
   content is TypeScript source, not JSON, so the schema accepts it.

   The script builds the JSON object in memory and calls `console.log(JSON.stringify(obj))`. Run
   `bun <absolute-builder-script-path> > <absolute-request-source-path>`; if the executor rejects
   that redirect with an approval-required or sandbox-denied error, use this one recovery with the
   same exact paths printed or derived from `mktemp -d`:
   `bun <absolute-builder-script-path> | tee <absolute-request-source-path> | wc -c`.

   Preserve the exact temporary path as printed by `mktemp -d`; do not rewrite `/var/...` as
   `/private/var/...` or guess another temporary path.

   **Method B (fallback): printf for short JSON.** Only for JSON under 200 bytes with no special
   characters. Pipe the literal string to a temp file with
   `printf '%s' '<json-string>' > <absolute-request-source-path>`. Single-quoted printf avoids shell
   variable, heredoc, command substitution, and backtick interpretation. **If printf fails or the
   JSON is long, use Method A.**

4. **Materialize, then invoke the owner.** Run
   `cat <absolute-request-source-path> | bun <agents-root>/scripts/write-json.ts <absolute-json-output-path>`;
   the writer reads stdin, validates JSON, pretty-prints it, and writes only inside the OS temp
   directory.

   After materialization succeeds, invoke the owning command separately with the same literal output
   path. Only the writer reads stdin; the owner command takes the JSON path as an argument. Never
   chain the owner command with the writer in one command. For the knowledge-base skill, run
   `bun <agents-root>/scripts/knowledge-base.ts reconcile <private-kb-root> <absolute-json-output-path>`
   separately after materialization succeeds; the argument order is fixed, the private-KB root first
   and the JSON output path second.

Forbidden for every KB reconciliation, AIDP capture, or other fixed JSON boundary: heredoc, shell
variables, command substitution, inline writers, Python, object-valued tool calls, direct
`JSON.stringify` or `echo` source writing, guessed temp paths such as `/tmp` or `/private/tmp`, and
the built-in write tool for JSON payloads; `JSON.stringify(request)` is not a fallback. The only
allowed source-file paths are the documented builder redirect, the short-JSON `printf` method, and
the stated `tee` recovery after a denied redirect; the writer pipe and separate owner invocation
remain mandatory. If an unlisted method was used, that output is INVALID: discard it and redo from
step 1. The writer entrypoint remains `write-json.ts`; the owning skill determines the `request`
schema and lifecycle, and the `request` itself follows that owner's contract.

### Temporary paths

Every temporary path must be printed by standalone `mktemp` or derived from `os.tmpdir()` evidence.
Never guess a platform temp path, reuse a placeholder, or create multiple temp directories for one
workflow when one OS temp directory with distinct files is sufficient. Standalone `mktemp` prints a
regular file path; when a workflow needs a directory to hold a builder script and its output, run
`mktemp -d` and use the directory it prints. Creating files under a plain `mktemp` path fails
because that path is a file, not a directory.
