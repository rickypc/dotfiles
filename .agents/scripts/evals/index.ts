/**
 * scripts/evals/index.ts - the one engine entrypoint.
 *
 * Three verbs: `measure` (the three signals of skills), `check` (never worse than the baseline) and
 * `verify` (measure every skill once and check each against its baseline). The pinned reader has its
 * own entrypoint, `scripts/evals/reader/index.ts`. Every verb shares the flag grammar of `utils/cli`.
 */
import { agentsRootOf } from '../../utils/agents-root.js';
import type { CommandBody, CommandDeclaration } from '../../utils/cli/declaration.js';
import { runMain } from '../../utils/cli/index.js';
import { nodeFileSystem } from '../../utils/filesystem.js';
import { checkBody } from './check.js';
import { measureBody, verifyBody } from './measure/index.js';
import { defaultMeasureDependencies, laneFor, systemLaneIo } from './measure/runtime.js';

/** Erases one verb body's data type so a group command holds every verb with its own shape. */
export const commandBodyFor = <Data>(body: CommandBody<Data>): CommandBody<unknown> => {
  const renderText = body.renderText;
  return {
    ...body,
    renderText: renderText === undefined ? undefined : (data: unknown) => renderText(data as Data),
  };
};
export const createCommand = (): CommandDeclaration<unknown> => {
  const agentsRoot = agentsRootOf(import.meta.dir);
  const measurement = defaultMeasureDependencies(agentsRoot, systemLaneIo, laneFor);
  return {
    commands: {
      check: commandBodyFor(checkBody({ agentsRoot, fileSystem: nodeFileSystem })),
      measure: commandBodyFor(measureBody(measurement)),
      verify: commandBodyFor(verifyBody(measurement)),
    },
    script: 'scripts/evals/index.ts',
    summary: 'Measure skills and check them against their baselines.',
  };
};
export const command = createCommand();
void runMain(command, import.meta.main);
