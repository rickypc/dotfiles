# Reusable scripts and utilities

Read this before writing a throwaway script. Reuse a bundled script or a `utils/` module instead of
rewriting it: import the module, or run the script and read its JSON envelope. Every script answers
`--help`, prints one envelope with `ok`, `command`, `data`, `diagnostics` and `exitCode`, and exits
0 on success, 1 on failure and 2 on a usage error. The command shapes are in
[script-contracts.md](script-contracts.md).

## In-process composition

A throwaway script is an SDK caller, not a shell wrapper. Import a domain function when one exists;
spawn a CLI only when no in-process function covers the operation. Independent probes use
`Promise.all` in the same script, but never run the same check twice concurrently.

| Task                                    | Reusable entrypoint                                                                             |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Validate a block-edit request           | `parsePatchFileRequest` from `utils/knowledge-base/patch-file/index.ts`                         |
| Apply and read back one file edit       | `applyPatchFile` from `scripts/knowledge-base/patch-file.ts`                                    |
| Measure one or more skills              | `measureSkills` from `scripts/evals/measure/index.ts`                                           |
| Wire the real reader and baseline files | `defaultMeasureDependencies`, `systemLaneIo`, `laneFor` from `scripts/evals/measure/runtime.ts` |
| Compare measurements                    | `checkSkill`, `compareSignals`, `parseSignals` from `scripts/evals/check.ts`                    |
| Read, write or execute locally          | `nodeFileSystem` from `utils/filesystem.ts`; `bunExecutor` from `utils/process.ts`              |

These evaluation and patch functions are library entrypoints; their CLI wrappers do not run when the
module is imported. Use the request schema in [script-contracts.md](script-contracts.md) without
probing it through failed commands.

```ts
import { nodeFileSystem } from '<agents-root>/utils/filesystem.ts';
import { parsePatchFileRequest } from '<agents-root>/utils/knowledge-base/patch-file/index.ts';
import { applyPatchFile } from '<agents-root>/scripts/knowledge-base/patch-file.js';
import { measureSkills } from '<agents-root>/scripts/evals/measure/index.js';
import {
  defaultMeasureDependencies,
  laneFor,
  systemLaneIo,
} from '<agents-root>/scripts/evals/measure/runtime.js';

const request = parsePatchFileRequest(requestJson);
await applyPatchFile(request, { fileSystem: nodeFileSystem });
const dependencies = defaultMeasureDependencies(agentsRoot, systemLaneIo, laneFor);
const measurement = await measureSkills(['skill'], dependencies, 'candidate');
```

## Scripts

| Script                                     | What it does                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| `scripts/knowledge-base/index.ts`          | Find, open, list, edit, write, move and verify files; search and capture records.       |
| `scripts/knowledge-base/write-json.ts`     | Write JSON from stdin as pretty JSON inside the temp folder, repairing slips.           |
| `scripts/skill-manager/md-guard.ts`        | Back up a Markdown file, then check its protected tokens after an edit.                 |
| `scripts/skill-manager/throwaway-check.ts` | Check that a throwaway script has every part of the playbook template.                  |
| `scripts/content-writer/reflow.ts`         | Wrap Markdown and MDX prose to 100 columns.                                             |
| `scripts/sanitize-hidden.ts`               | Find and strip hidden characters and odd dashes.                                        |
| `scripts/content-writer/prose-cues.ts`     | Report filler and AI-sounding prose cues in a draft.                                    |
| `scripts/validate/lint.ts`                 | Run Biome, declaration order, the size check and the skill checks together.             |
| `scripts/validate/biome-checker.ts`        | Run Biome, `bun check` and declaration order on named paths.                            |
| `scripts/validate/declaration-order.ts`    | Check top-level declaration order; `--apply` runs the safe reorder packet.              |
| `scripts/validate/type-hints.ts`           | Report language-service diagnostics the compiler never prints.                          |
| `scripts/bun-test-generator/index.ts`      | Print the canonical test path and validate test boundaries.                             |
| `scripts/plans/task-log.ts`                | Keep the in-flight task log and archive old generations.                                |
| `scripts/evals/index.ts`                   | Measure skills (`measure`, `--train`), compare to a baseline (`check`), `verify`.       |
| `scripts/plans/aidx-step.ts`               | Drive one plan step at a time: `start`, `next`, `done`, `deviation`, `close`, `retire`. |
| `scripts/validate/skills.ts`               | Validate skill packages, query sets, links and resources.                               |
| `scripts/validate/instruction-size.ts`     | Check the size ceilings of skills and `AGENTS.md`.                                      |
| `scripts/content-writer/finish.ts`         | Run the finish checks over edited prose.                                                |
| `scripts/validate/model-check.ts`          | Benchmark the configured endpoint models.                                               |

## Utilities

| Module                                               | What it gives a script                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `utils/cli/`                                         | The command base: parsing, usage text, the envelope and exit codes.                |
| `utils/filesystem.ts`                                | A small injectable file system: `exists`, `readFile`, `writeFile`, `readdir`.      |
| `utils/process.ts`                                   | An injectable command executor with captured output.                               |
| `utils/agents-root.ts`                               | Resolve `<agents-root>` from a script's own location.                              |
| `utils/knowledge-base/lenient-json.ts`               | Read JSON a model wrote by hand, repairing only meaning-safe slips.                |
| `utils/knowledge-base/patch-file/`                   | The block-edit engine behind `knowledge-base edit` and `write`.                    |
| `utils/knowledge-base/`                              | The file index, read, search, transport and envelope pieces behind the file verbs. |
| `utils/knowledge-base/okf.ts`                        | Parse, validate and render OKF knowledge records.                                  |
| `utils/content-writer/reflow/`                       | The 100-column Markdown reflow engine.                                             |
| `utils/sanitize/`                                    | Hidden-character detection and removal.                                            |
| `utils/content-writer/prose-cues.ts`                 | The fixed list of prose cues.                                                      |
| `utils/plans/`                                       | Plan step parsing and the step state file.                                         |
| `utils/plans/task-log/`                              | The task ledger, archive and handoff.                                              |
| `utils/skill-manager/`                               | Skill package paths and the evaluation-path rules.                                 |
| `utils/knowledge-base/binary/`                       | The binary content router.                                                         |
| `utils/review/`                                      | Pairing and staleness rules of the review surface.                                 |
| `utils/validate/declaration-order.ts`                | The declaration-order checker and its action packets.                              |
| `utils/validate/immutable-agents-config.ts`          | The guard for the protected `.agents` configuration files.                         |
| `utils/contracts.ts`, `utils/validate/validation.ts` | Shared check-result types and their summary helpers.                               |
| `utils/skill-manager/scan-ignore.ts`                 | Skill folders that every scan must skip.                                           |
| `utils/skill-manager/run-log.ts`                     | Append one short line to the throwaway-script run log, newest 500 kept.            |
| `utils/skill-manager/throwaway-check.ts`             | The part list and messages behind the throwaway-script checker.                    |

## Writing a throwaway script

Follow [throwaway-script-playbook.md](throwaway-script-playbook.md). Import the modules above and
run the scripts above; do not copy their logic. When a task repeats, ask the owner to add it here as
a bundled script.
