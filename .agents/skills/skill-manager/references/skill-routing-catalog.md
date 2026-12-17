# Skill routing catalog

One row per installed skill: the quick-start input the caller passes and the condition that routes a
request to it. `Skill Manager` owns this catalog; the rows mirror each package's `argument-hint` and
description, and the owning `SKILL.md` remains the authoritative grammar. Resolve project-local
skills first, then the global fallback, then an installed runtime or plugin skill when neither has
an owner.

| Skill                        | Quick-start input                                                                           | Use when                                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/aidp`                      | `<goal-and-concerns>`                                                                       | An incomplete or complete request needs evidence intake, clarification, and one explicit six-section execution plan handed to `/aidx`.                                               |
| `/aidx`                      | `<plan-path-relative-or-absolute>`                                                          | One materialized six-section plan needs deterministic execution, delegated ownership, fresh verification, and mapped completion or repair evidence.                                  |
| `/knowledge-base`            | `<verb> <root> <query\|target\|request...>`                                                 | Code and context retrieval: find, open, list, inspect, edit, write, move and verify files under an approved root, and search, read, capture, reconcile or import private-KB records. |
| `/biome-checker`             | `<path> [path...]`                                                                          | Explicit JavaScript or TypeScript paths need Biome, bun check, and declaration-order checks.                                                                                         |
| `/bun-test-generator`        | `<sut-path> <all\|method-list\|method-range>`                                               | A selected JavaScript/TypeScript unit needs quality-focused Bun tests or an existing Jest test must be converted.                                                                    |
| `/review`                    | `audit <requirements-source> [--from <commit>] [--paths a,b]` or `surface <items-manifest>` | Findings are wanted on code changes against requirements, or a human must review many agent-made items or anything that needs the senses.                                            |
| `/frontend`                  | `<ui-brief-or-react-scope> <affected-screens> <design-system> <acceptance-criteria>`        | A user-facing web UI is designed, refreshed or reviewed, or React and React Native code is written, fixed or reviewed.                                                               |
| `/playwright-test-generator` | `<criteria> <project-root> <playwright-runner>`                                             | Browser flows, responsive layout, or an explicit browser-performance budget need retained project-local regression tests.                                                            |
| `/content-writer`            | `<objective> <audience> <format> <constraints> <citation-style>`                            | Research-backed content must be drafted, refreshed, or validated.                                                                                                                    |
| `/skill-manager`             | `<operation> [arguments]`                                                                   | An Agent Skill or agent-instruction document, including `AGENTS*.md`, needs lifecycle work.                                                                                          |

A row is a quick-start aid, not an activation source: a skill's own `SKILL.md` description decides
loading, and a missing row never proves a skill is unavailable. Skills this catalog does not list,
including project-local and plugin skills, stay reachable through the resolved skills directory.
