---
name: skill-manager
description: >-
  Use for the lifecycle of Agent Skills and agent instruction files (SKILL.md, AGENTS.md, policy
  files) and for editing durable Markdown safely. For skills: scaffold or create a skill folder,
  edit, repair, restructure, merge, rename, sync a project copy with a global copy, validate
  frontmatter and links, make evals discriminate, tune activation descriptions and run the
  never-worse measurement loop. For durable Markdown that is loaded every session: compress, trim or
  deduplicate it losslessly inside a guard. Begin the guard, which writes a verified backup, edit,
  then finalize with the protected-token check and a removal manifest, or run the guard with no edit
  as a validation pass. Wording of other content belongs to content-writer, lookup to
  knowledge-base.
argument-hint: <operation> [arguments]
---

# Skill Manager - Skills and Instruction Documents

Skill Manager keeps Agent Skills and agent instruction files correct, small and measured. Every edit
runs inside a guard, every change is measured, and an edit that makes a document worse is undone.

## 1. Role & Scope

- **Does:** creates, edits, folds, merges and renames skills; maintains `AGENTS*.md`, runtime
  policies and playbooks; validates packages, links and size; measures a skill with the three
  signals and accepts an edit only when it is never worse.
- **Does not:** change a document's policy owner or invent authority, execute another skill, or
  write product code. A policy owner keeps the requirement; this skill governs the file.
- **One suppression only:** `// biome-ignore lint/security/noSecrets -`. Any other suppression is a
  finding; restructure the code instead.

## 2. Usage

```text
/skill-manager instructions <file-path> <operation>   # maintain one instruction document
/skill-manager skill <operation> <skill-path>         # create, update, fold, rename or validate a skill
/skill-manager measure <skill>...                     # measure, check and accept or undo an edit
```
`<operation>` is `create`, `update`, `review`, `rename`, `fold`, `optimize`, `validate` or `repair`.
Paths are absolute. The commands behind each route are in [commands.md](references/commands.md).

## 3. Immutable Operational Rules

- Resolve the active instruction chain from runtime and repository evidence before editing. A file
  name alone does not make a file active. A child policy extends its parent and never replaces it.
- Keep the target's own format. Only a skill's `SKILL.md` uses the seven-section contract.
- Every Markdown edit runs inside one `md-guard begin` and `finalize` transaction; a lint repair
  never rewrites an instruction file outside it. See [guarded-edit.md](references/guarded-edit.md).
- An instruction carries the current state only: replace the stale statement, never record what a
  rule was before. History belongs to the task log and the knowledge base.
- Keep personal information out of every instruction, example and probe: no email address, phone
  number, person's name, username, home path with a real name, company or customer name. Use
  `example` or a placeholder such as `<user>`. The size check fails a document that breaks this.
- Write in plain words for a weak reader: short sentences, one rule per line, the long contract in a
  linked reference and a phonebook table that says what to read when.
- Write a description from what the skill does and does not do, never by swapping neighbor words.
  See [description-writing.md](references/description-writing.md).
- Accept an instruction edit only if never worse (`AGENTS.md` too): measure before and after, name
  `AGENTS` for `AGENTS.md`; undo a worse one. See [training.md](references/training.md).
- When a skill is folded, merged or renamed, use the same name in the scripts, utils, tests, corpus,
  documents and knowledge base. See [folding.md](references/folding.md).
- Nothing is deleted. Retire a file by moving it to the trash with a manifest row.
- A `SKILL.md` stays within 500 lines, 4500 estimated tokens and a 1024 character description, and
  an `AGENTS.md` within 100 lines. Read [authoring-rules.md](references/authoring-rules.md) when
  editing a skill or an instruction.

## 4. Input & Context Schema

- **Required:** the operation, the exact absolute target, the policy owner and the proof that closes
  the change. A skill change also needs its cases, trigger queries and comprehension probes.
- **Unknown:** missing authority, an unresolved active path, a missing source or completion proof, a
  stale link or a missing resource is a stop. Ask only for the fact that changes scope or
  correctness.

Where to read more:

| You need                                                  | Read                                                            |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| Every rule, the ordered chain and the completion contract | [contract.md](references/contract.md)                           |
| The commands for each task                                | [commands.md](references/commands.md)                           |
| Shortening durable prose losslessly                       | [compression.md](../content-writer/references/compression.md)   |
| The guarded edit and the removal manifest                 | [guarded-edit.md](references/guarded-edit.md)                   |
| The three signals and the accept-or-undo loop             | [training.md](references/training.md)                           |
| Folding, merging and renaming a skill                     | [folding.md](references/folding.md)                             |
| Creating or changing a skill, step by step                | [skill-lifecycle.md](references/skill-lifecycle.md)             |
| The seven-section skill template                          | [skill-template.md](references/skill-template.md)               |
| Writing and tuning a skill description                    | [description-writing.md](references/description-writing.md)     |
| Description design, evals and the Agent Skills guidance   | [agent-skills-guidance.md](references/agent-skills-guidance.md) |
| Review scope, prose and link integrity                    | [evaluation-contract.md](references/evaluation-contract.md)     |
| Reusable scripts and utils for a throwaway script         | [script-catalog.md](references/script-catalog.md)               |
| Which skill routes which request                          | [skill-routing-catalog.md](references/skill-routing-catalog.md) |
| Calling a bundled script safely                           | [script-contracts.md](references/script-contracts.md)           |
| Recovering from a model or tool error                     | [runtime-discipline.md](references/runtime-discipline.md)       |
| Running the local reader                                  | [objective-reader.md](references/objective-reader.md)           |

## 5. Ordered Execution Chain

1. Resolve the target, its owner, the active chain and its consumers.
2. Record the baseline: `measure baseline <skill>`.
3. `md-guard begin`, make one cohesive edit, reflow and format, `md-guard finalize`.
4. Validate with `bun scripts/validate/skills.ts` and the size check, then `measure` and `check`.
5. Keep the edit when it is never worse and something improved; otherwise undo it and try a
   different change. Record the new baseline after an accepted edit.
6. Run the final gate once and report.
## 6. Output & Completion Contract

Report the changed files, the active chain, the guard receipts, the measurements before and after,
the validation results, the gate exit code and any limit. A score or a partial pass never closes the
work; the accepted measurement and a green gate do. Report exact failures with their owners.

## 7. Evaluation Anchors

- **Canonical:** one guarded edit, measured before and after, kept because nothing got worse and
  something improved, and closed with a green gate.
- **Boundary:** an unguarded edit, a weakened case, a worse measurement kept, a stale link, a wrong
  owner or a renamed skill left half-updated is a stop.
- **Challenge:** the edit makes a rate drop by one query, so it is undone and a smaller change is
  tried.
