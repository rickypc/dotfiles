# JSON in one shot

Write any JSON request with one command and a quoted heredoc. Nothing inside a quoted heredoc is
expanded, so quotes, backticks, dollar signs and newlines stay exactly as typed.

```text
bun <agents-root>/scripts/knowledge-base/write-json.ts <absolute-output-path-under-the-temporary-directory> <<'JSON'
{ "any": "json", "body": "text with `backticks`, $HOME and
real newlines" }
JSON
```

The writer reads the JSON, fixes the slips that cannot change its meaning, writes it pretty-printed
and prints the path. It fixes: a code fence around the text, a byte-order mark, a raw newline or tab
inside a string, and a comma before a closing bracket. It names each fix it made. For anything else,
such as an unescaped double quote inside a string, it prints the line, the column and the line of
text, writes nothing, and exits 1. Fix that one spot and run the same command again.

Only the writer reads stdin. Run the owning command in a separate call with the same output path:
for the knowledge base,
`bun <agents-root>/scripts/knowledge-base/index.ts reconcile <private-kb-root> <absolute-json-output-path>`.
For a change to a file, skip the writer:
`bun <agents-root>/scripts/knowledge-base/index.ts edit <root> -` or `write <root> -` takes the same
heredoc directly.

## Temporary paths

Print a temporary path with `mktemp` (a file) or `mktemp -d` (a folder), or derive it from the
operating-system temporary directory. Never guess `/tmp` or `/private/tmp`, and keep one temporary
folder per workflow with distinct files.
