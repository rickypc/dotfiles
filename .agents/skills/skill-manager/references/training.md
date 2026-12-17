# Measuring and accepting an edit

An edit to a skill or an instruction document is accepted only when it is never worse. The same rule
trains a skill: propose a smaller or clearer text, measure it, keep it only when nothing got worse
and something got better.

## The three signals

| Signal        | What it counts                                                                   | Where it comes from                          |
| ------------- | -------------------------------------------------------------------------------- | -------------------------------------------- |
| Trigger       | Held-out routing queries answered correctly: did the reader pick the right skill | `corpus/skills/<skill>/trigger-queries.json` |
| Comprehension | Multiple-choice probes about the skill documents answered correctly              | `corpus/skills/<skill>/comprehension/*.json` |
| Tokens        | The document size as characters divided by four                                  | The `SKILL.md` text                          |

Rates compare by cross-multiplication, so rounding never decides a verdict. A skill is worse when
its trigger rate or its comprehension rate drops, or its tokens grow. A trigger rate below 85% is
also worse, whatever the baseline says: an agent skips a skill that does not trigger when it should,
so rewrite the description until the rate is back at or above the floor. Structural cases
(`corpus/skills/<skill>/cases.jsonl`) are an extra guard that `bun scripts/validate/skills.ts`
checks; a skill with no structural case is valid.

## Instruction documents

Every instruction edit is measured, skill or not. A skill reference or `SKILL.md` is measured
through its skill. `AGENTS.md` is measured through the document name `AGENTS`:
`measure <label> AGENTS` runs the probes in `corpus/comprehension/AGENTS.json` and counts the tokens
of `AGENTS.md`. It has no trigger queries, and its baseline is
`corpus/comprehension/baselines/AGENTS.json`. The `measure` report line `worse than the baseline` is
the verdict, because `check` accepts only skills. After an accepted edit, copy
`<tmpdir>/agents-measure/<label>-AGENTS.json` over that baseline.

## Commands

Run them from `<agents-root>` with the real home directory.

| Command                                                      | What it does                                                                                                                                                                                   |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun scripts/evals/index.ts measure <label> <skill...>`      | Runs the reader once for the skills. The label `baseline` records the baseline; any other label writes `<tmpdir>/agents-measure/<label>-<skill>.json` and the printed report to `<label>.txt`. |
| `bun scripts/evals/index.ts measure <label> <skill> --train` | Runs only the train trigger queries and lists the failed ids, to guide a description rewrite. It records nothing.                                                                              |
| `bun scripts/evals/index.ts check <skill> --current <file>`  | Fails when the measurement file is worse than the baseline.                                                                                                                                    |
| `bun scripts/evals/index.ts verify`                          | Measures every skill and fails when any is worse; the report is `<tmpdir>/agents-measure/verify.txt`.                                                                                          |
| `bun scripts/validate/skills.ts`                             | Checks packages, structural cases, query sets, prose links and resources.                                                                                                                      |
| `bun scripts/validate/instruction-size.ts`                   | Checks the size ceilings.                                                                                                                                                                      |

The reader sees every skill's name and description, so a trigger result depends on the whole
catalog. Measure one skill per run when comparing with a baseline, and record the baselines again
after the catalog changes (a fold, a merge, a rename or a new description).

The agent runs the reader itself. Measure once per batch of edits, then read the report file; never
ask the user to paste long output.

## The loop

1. Record the baseline before editing: `measure baseline <skill>`.
2. Edit one document inside a guard transaction ([guarded-edit.md](guarded-edit.md)).
3. `measure <label> <skill>`, then
   `check <skill> --current <tmpdir>/agents-measure/<label>-<skill>.json`.
4. Keep the edit only when `check` passes and a signal improved or the tokens fell. Otherwise
   restore the guard backup and try a different change; never rerun unchanged input.
5. After an accepted edit run `measure baseline <skill>` again so the new numbers are the baseline.
   Use only the train queries and probes to guide an edit; the validation split stays hidden from
   edits. Never change a probe's expected label to fit an answer, and never weaken a case after a
   failure. Retire a probe only when the edit made its question false, and keep its entry with a
   reason.

## Ceilings

`AGENTS.md` stays within 100 lines. A `SKILL.md` stays within 500 lines, 4500 estimated tokens and a
1024 character description, and names no coding-assistant product.
