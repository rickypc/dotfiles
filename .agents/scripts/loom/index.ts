/**
 * The loom engine: the single measurement surface for every instruction document.
 *
 * One entry point owns every verb. The lanes (`measure`, `pin`), the document gate (`record`,
 * `verify`, `calibrate`, `evaluate-batch`, `package-check`), the rewrite channels (`edit`), the
 * Gemma reader runtime (`answer`, `batch`, `suggest`), and the skill and instruction lifecycle
 * (`skill-audit`, `skill-train`, `skill-packet`, and the rest of the `skill-` verbs) all route through
 * this one CLI. The reader runtime lives at `./runtime`, the gate at `./gate`, the skill-manager
 * group at `./skill-manager`, and the rewrite boundary at `./boundary`; no other script spawns
 * Gemma4 or owns a rewrite boundary, so this engine is the only process that does.
 *
 * Every verb shares one flag grammar through `utils/cli`, so `--lane`, `--all`, `--write`,
 * `--dry-run`, `--report`, `--format`, and `--agents-root` mean the same thing here as in every other
 * CLI-facing script.
 */

import { agentsRootOf } from '../../utils/agents-root.js';
import type { CommandDeclaration } from '../../utils/cli/declaration.js';
import { runMain } from '../../utils/cli/index.js';
import { nodeFileSystem } from '../../utils/filesystem.js';
import { type BoundaryAnswer, boundaryAnswer } from './boundary.js';
import { commandBodyFor } from './commands.js';
import { editBody } from './edit.js';
import { buildCommand as buildGateCommand } from './gate/command.js';
import { defaultDependencies, run } from './gate/index.js';
import { measureBody } from './measure.js';
import { pinBody } from './pin.js';
import { createCommand as createRuntimeCommand } from './runtime/index.js';
import { buildCommand as buildSkillCommand } from './skill-manager/command.js';
import { run as runSkillManager } from './skill-manager/index.js';

/**
 * The default `edit` boundary. No provider endpoint, credential, or model identifier is configured or
 * embedded: the executing session already owns them, and the boundary module in `./boundary.ts` writes
 * the bundle the child reads and hands the handoff prompt back through the caller's own error stream.
 */
const editBoundary: BoundaryAnswer = boundaryAnswer;

export const createCommand = (): CommandDeclaration<unknown> => {
  const gate = buildGateCommand(run, () => defaultDependencies());
  const runtime = createRuntimeCommand();
  const skillManager = buildSkillCommand(runSkillManager, {});
  return {
    commands: {
      ...(gate.commands ?? {}),
      ...(runtime.commands ?? {}),
      ...(skillManager.commands ?? {}),
      edit: commandBodyFor(
        editBody({
          agentsRoot: agentsRootOf(import.meta.dir),
          boundary: editBoundary,
          fileSystem: nodeFileSystem,
        }),
      ),
      measure: commandBodyFor(measureBody({ readText: (path) => Bun.file(path).text() })),
      pin: commandBodyFor(
        pinBody({ agentsRoot: agentsRootOf(import.meta.dir), fileSystem: nodeFileSystem }),
      ),
    },
    script: 'scripts/loom/index.ts',
    summary:
      'Measure, gate, edit, and maintain instruction documents through one engine; --agents-root selects the content root.',
  };
};

export const command = createCommand();

void runMain(command, import.meta.main);
