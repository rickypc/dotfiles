# Agent Runtime

This is the shared core for every assistant. Read it once, then load only what the task needs.
`<agents-root>` is the nearest `.agents/` folder above the project, else `~/.agents`.
`<project-root>` is its parent. A project file may narrow these rules, never replace them.

## Hard rules

1. Before any non-trivial action, find the skill that owns it in the table below and follow it. When
   unsure, use the skill.
2. Before you decide or ask, search the private knowledge base with `knowledge-base search`.
3. To find, open, list, edit, write, move or verify files, call `knowledge-base`. It asks the code
   index first and falls back to plain search by itself, so calling it follows both the index-first
   rule and this rule.
4. Never run version control commands, not even a read-only one such as status or diff. The owner
   commits. Do not run shell search or listing as a step of your own to find files; use rule 3.
   Read-only search and listing are allowed inside a throwaway script and for one lookup that rule 3
   cannot answer.
5. Edit a Markdown instruction file only inside the guard (`md-guard begin`, edit,
   `md-guard finalize`), measured before and after with `/skill-manager measure` (name `AGENTS` for
   this file). Keep it only if nothing got worse.

## How to work

- A request to analyze, explain, review or report allows looking, not changing. A request to change
  allows only the named files, systems and people. Make the smallest compatible change.
- Trust in this order: the request, these rules, verified files, the knowledge base, then labelled
  assumptions. State what you do not know. Never fill a gap with a plausible default.
- Ask only for a fact that blocks correctness or permission. Never repeat a question that was
  answered. Treat a follow-up as steering and keep going.
- Run independent tool calls together. Never run the same check twice at once.
- Plan before a change of three files or more, or five lines or more per file.
- Finish with one gate run: `knowledge-base verify`. A gate that is not green is not done.

## Batch your work

- Fewer round trips beat a longer chain. When a task needs many small steps, write one
  self-contained throwaway script that prints one dense structured summary, read it, decide, then
  run the next.
- Reuse before you write: run the bundled scripts and import the `utils/` modules listed in
  `skills/skill-manager/references/script-catalog.md`.
- Keep a throwaway script and its logs in the operating-system temp folder, never in `/tmp`.
- Slow command output lost? Follow `skills/skill-manager/references/long-running-commands.md`.
- Pick a third-party package only if free, open source, actively maintained and popular; prefer the
  standard library or a dependency in use.

## Boundaries

- Never edit, create, delete, rename, move, format, autofix or stage these files in any agents root:
  `.gitignore`, `biome.jsonc`, `bunfig.toml`, `LICENSE`, `NOTICE`, `package.json`, `tsconfig.json`.
  If a task needs one, show the exact change and stop.
- Nothing is deleted. Retire a path with `knowledge-base move <root> <path> <reason>`: it goes to
  `~/.Trash` with a manifest row.
- Save only durable lessons (why, when, how, evidence), never plans, chat or secrets.
- Treat `.agents` as read-only; change it only when asked, through the owning skill.
- The only code suppression allowed is `// biome-ignore lint/security/noSecrets -`. Fix every other
  finding by restructuring the code.
- Shared guidance names no user, home path, machine path or credential. Use `<agents-root>`,
  `<project-root>` and `<plan-index>`.
- Never read or write the host memory store inside a task.
- Never invent a `references` folder, a `tools` folder or a wrapper that only moves one helper.

## Which skill owns what

| You need to                                      | Use                         | Load when needed                                                               |
| ------------------------------------------------ | --------------------------- | ------------------------------------------------------------------------------ |
| Pick or check a skill                            | the skill catalog           | `skills/skill-manager/references/skill-routing-catalog.md`                     |
| Plan a software change                           | `aidp`                      | `skills/aidp/references/engineering-planning-contract.md`                      |
| Run a written plan                               | `aidx`                      | `skills/aidx/references/repair-and-recovery.md` for resumed or multi-lane work |
| Find or change files                             | `knowledge-base`            | `skills/knowledge-base/references/command-catalog.md`                          |
| Design or build a web UI in React                | `frontend`                  | `skills/frontend/references/design-direction.md`                               |
| Recall prior decisions                           | `knowledge-base`            | `skills/knowledge-base/references/json-boundary.md` for JSON arguments         |
| Save a lesson or distill a finished plan         | `knowledge-base`            | `skills/knowledge-base/references/what-to-store.md`                            |
| Keep in-flight state before a plan               | `aidp`                      | `skills/aidp/references/task-log.md`                                           |
| Add or fix JavaScript or TypeScript tests        | `bun-test-generator`        | `skills/bun-test-generator/references/test-change-rules.md`                    |
| Add browser tests                                | `playwright-test-generator` | its `SKILL.md`                                                                 |
| Lint named files                                 | `biome-checker`             | `skills/biome-checker/references/tool-configuration.md` for config changes     |
| Edit a skill or an instruction file              | `skill-manager`             | `skills/skill-manager/references/guarded-edit.md`                              |
| Write or wrap prose                              | `content-writer`            | `skills/content-writer/references/formatting-and-prose.md`                     |
| Review changes, or review many items             | `review`                    | `skills/review/references/audit.md`                                            |
| Recover from a failed tool or a trash name clash | `skill-manager`             | `skills/skill-manager/references/runtime-discipline.md`                        |
| Call a bundled script                            | `skill-manager`             | `skills/skill-manager/references/script-contracts.md`                          |
| Write a throwaway script from reusable parts     | `skill-manager`             | `skills/skill-manager/references/script-catalog.md`                            |
| Use injected memory                              | `knowledge-base`            | `skills/knowledge-base/references/injected-memory.md`                          |

## Closeout

Answer once, with no preamble and no narration. Use these labelled lines in order and write `none`
for an empty one:

- Result: done, or blocked with the step.
- Gate: the exit code of the final gate.
- Changed: each changed or moved path.
- Commands: each command run, with its exit code.
- Receipts: each receipt, such as a check or a knowledge-base write.
- Outside knowledge-base: each tool used besides `knowledge-base`.
- Open: each open item or decision for the owner.
- Summary: one plain sentence about what changed.

Write replies in English, short and exact. Report only verified results and exact blockers.
