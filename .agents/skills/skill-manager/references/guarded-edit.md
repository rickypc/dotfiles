# Guarded edit: `md-guard`

Every edit of a durable Markdown file (an instruction document, a skill, a reference) runs inside
one guard transaction. The guard keeps a verified backup and checks that protected Markdown tokens
survive. It refuses sensitive paths, non-Markdown files and raw private configuration.

| Command    | Arguments                                     | When to use                                               | What it does                                                                                       |
| ---------- | --------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `begin`    | `<absolute-markdown-path>`                    | Before editing one eligible file                          | Writes a backup and a lock under `tmpdir()/md-guard`; returns the exact `finalize` action.         |
| `finalize` | `<absolute-markdown-path> [removal-manifest]` | After the edit, with the exact action `begin` returned    | Compares protected tokens with the backup; on success removes the backup and lock, returns `done`. |
| `guard`    | `<absolute-markdown-path>`                    | A no-edit check, for example after a knowledge-base write | Runs `begin` and `finalize` in one shot; returns `guarded`.                                        |

Run it as `bun <agents-root>/scripts/skill-manager/md-guard.ts <verb> <path>`. The verb comes before
the path.

## Rules

- Begin once per file. Edit only that file. Never edit the backup or the lock, and never start a
  second transaction for the same file.
- Protected tokens are code fences, URLs, inline code, links and frontmatter. They must survive
  unless each removed token is listed in a removal manifest.
- On a failure keep the backup and lock, report the exact error and repair the one file. Never clean
  temporary files by hand.
- A `done` receipt proves only that the protected tokens survived. It does not prove that the
  meaning is intact or that the edit helped; the never-worse rule in [training.md](training.md)
  judges that.

## Removal manifest

Use it only when an edit removes a protected token on purpose, for example when text moves to a
linked reference. Every removed token needs its own entry:

```json
{
  "sourcePath": "<absolute-markdown-path>",
  "removals": [
    {
      "basis": "<duplicate|false-positive|superseded-contract|user-request>",
      "justification": "<why this exact protected token is intentionally removed>",
      "token": "<exact protected Markdown token>"
    }
  ]
}
```
The guard rejects a token that was not in the original, one that is still present, a duplicate entry
and a justification shorter than 20 characters.

## The edit flow

1. `begin <path>`.
2. Edit through `knowledge-base edit` or a full rewrite. Keep lines within the 100 column band with
   `bun <agents-root>/scripts/content-writer/reflow.ts <path> --band --write`, then format with
   Biome.
3. `finalize <path>`; add a manifest only for tokens that moved or were retired.
4. Measure the document (see [training.md](training.md)). If it is worse, restore the backup that
   `begin` wrote, or edit again inside a new transaction.
