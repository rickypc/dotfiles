/**
 * The loom engine: the single measurement surface for every instruction document.
 *
 * One entry point owns every verb. The lanes (`measure`, `pin`), the document gate (`record`,
 * `verify`, `calibrate`), the rewrite channels (`edit`), the
 * Gemma reader runtime (`reader`), and the skill and instruction lifecycle
 * (`skill audit`, `skill train`, `skill packet`, and the rest of the `skill` sub-verbs) all route through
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
import { boundaryBundleFor } from './boundary.js';
import { commandBodyFor } from './commands.js';
import { editBody } from './edit.js';
import { buildCommand as buildGateCommand } from './gate/command.js';
import { defaultDependencies, run } from './gate/index.js';
import { groupBody } from './group.js';
import { measureBody } from './measure.js';
import { pinBody } from './pin.js';
import {
  createCommand as createRuntimeCommand,
  defaultDependencies as defaultRuntimeDependencies,
} from './runtime/index.js';
import { buildCommand as buildSkillCommand } from './skill-manager/command.js';
import { run as runSkillManager } from './skill-manager/index.js';

export const createCommand = (): CommandDeclaration<unknown> => {
  const gate = buildGateCommand(run, () => defaultDependencies());
  const runtime = createRuntimeCommand(defaultRuntimeDependencies);
  const skillManager = buildSkillCommand(runSkillManager, {});
  return {
    commands: {
      ...(gate.commands ?? {}),
      reader: groupBody(
        'reader',
        'Run the pinned local objective reader: answer, batch, or suggest.',
        runtime.commands ?? {},
      ),
      ...(skillManager.commands ?? {}),
      edit: commandBodyFor(
        editBody({
          agentsRoot: agentsRootOf(import.meta.dir),
          bundleFor: boundaryBundleFor,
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
