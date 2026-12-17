# Commands of the skill lifecycle

| Task                               | Command                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| Check every skill package          | `bun scripts/validate/skills.ts`                                                             |
| Check the size ceilings            | `bun scripts/validate/instruction-size.ts`                                                   |
| Lint, order and size together      | `bun scripts/validate/lint.ts`                                                               |
| Guard a Markdown edit              | `bun scripts/skill-manager/md-guard.ts begin\|finalize\|guard <absolute-markdown-path>`      |
| Reflow Markdown to 100 columns     | `bun scripts/content-writer/reflow.ts <path> --band --write`                                 |
| Preview or strip hidden characters | `bun scripts/sanitize-hidden.ts .`, then the same with `--write` after reviewing the preview |
| Measure, check and verify skills   | `bun scripts/evals/index.ts measure\|check\|verify` (see [training.md](training.md))         |
| Edit text by exact block           | `bun scripts/knowledge-base/index.ts edit <root> -` with the request on stdin                |
| Write JSON with quotes in one shot | `bun scripts/knowledge-base/write-json.ts <output-path>` with a quoted heredoc on stdin      |
| Run the final gate                 | `bun run test`                                                                               |

Create a skill by copying the scaffold in [skill-template.md](skill-template.md) into
`skills/<name>/SKILL.md`, then add `corpus/skills/<name>/` with `cases.jsonl`,
`trigger-queries.json`, `comprehension/`, `rubric.md` and a recorded `baseline.json`. Use `--help`
of any script for its exact flags; read its owning section before running it.
