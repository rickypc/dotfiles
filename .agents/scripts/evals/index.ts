/**
 * scripts/evals/index.ts - the one engine entrypoint for every measurement verb.
 *
 * The deterministic eval lane over promptfoo (`compile`, `run`, `report`), the document gate
 * (`record`, `verify`, `calibrate`), the rewrite boundary (`edit`), the Gemma reader runtime
 * (`reader`), the lanes (`measure`, `pin`), the behavior route (`behavior-run.ts`), and the skill
 * and instruction lifecycle (`skill audit`, `skill train`, `skill packet`, and the rest of the
 * `skill` sub-verbs) all route through this one CLI. No other script spawns Gemma4 or owns a
 * rewrite boundary, so this engine is the only process that does.
 *
 * Every verb shares one flag grammar through `utils/cli`, so `--lane`, `--all`, `--write`,
 * `--dry-run`, `--report`, `--format`, and `--agents-root` mean the same thing here as in every other
 * CLI-facing script.
 */

import { agentsRootOf } from '../../utils/agents-root.js';
import type { CommandDeclaration } from '../../utils/cli/declaration.js';
import { runMain } from '../../utils/cli/index.js';
import { nodeFileSystem } from '../../utils/filesystem.js';
import { createCommand as createBehaviorCommand } from './behavior-run.js';
import { boundaryBundleFor } from './boundary.js';
import { commandBodyFor } from './commands.js';
import { compileBody } from './compile.js';
import { defaultDependencies, type EvalsDependencies } from './dependencies.js';
import { editBody } from './edit.js';
import { buildCommand as buildGateCommand } from './gate/command.js';
import { defaultDependencies as defaultGateDependencies, run } from './gate/index.js';
import { groupBody } from './group.js';
import { measureBody } from './measure.js';
import { pinBody } from './pin.js';
import {
  createCommand as createRuntimeCommand,
  defaultDependencies as defaultRuntimeDependencies,
} from './reader/index.js';
import { reportBody } from './report.js';
import { runBody } from './run.js';
import { buildCommand as buildSkillCommand } from './skill/command.js';
import { run as runSkillManager } from './skill/index.js';

export type { EvalsCompileReceipt, EvalsCompileRequest } from './compile.js';
export { compileEvalConfig } from './compile.js';
export type { EvalsDependencies } from './dependencies.js';
export type { EvalsReportFailure, EvalsReportReceipt, EvalsReportRequest } from './report.js';
export { reportEvalResults } from './report.js';
export type { EvalsRunReceipt, EvalsRunRequest } from './run.js';
export { runEvalConfig } from './run.js';

export const createCommand = (
  overrides: Partial<EvalsDependencies> = {},
): CommandDeclaration<unknown> => {
  const dependencies = { ...defaultDependencies(), ...overrides };
  const gate = buildGateCommand(run, () => defaultGateDependencies());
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
      behavior: groupBody(
        'behavior',
        'Prepare, seal, and aggregate behavior evaluation runs.',
        createBehaviorCommand().commands ?? {},
      ),
      compile: compileBody(dependencies),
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
      report: reportBody(dependencies),
      run: runBody(dependencies),
    },
    script: 'scripts/evals/index.ts',
    summary:
      'Measure, gate, edit, and maintain instruction documents through one engine; --agents-root selects the content root.',
  };
};

export const command = createCommand();

void runMain(command, import.meta.main);
