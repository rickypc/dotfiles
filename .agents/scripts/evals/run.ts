import { join } from 'node:path';
import type { CommandBody } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import type { EvalsDependencies } from './dependencies.js';
import { assertConfigPath } from './dependencies.js';

export interface EvalsRunReceipt {
  readonly configPath: string;
  readonly exitCode: number;
  readonly outcome: 'failed' | 'passed';
  readonly resultsPath: string;
}

export interface EvalsRunRequest {
  readonly configPath: string;
}

/** The exit code promptfoo returns when assertions failed, as opposed to a hard error. */
const PROMPTFOO_FAILURE_EXIT_CODE = 100;

const RESULTS_SUFFIX = '.results.json';

const resultsPathFor = (configPath: string): string =>
  `${configPath.slice(0, -'.json'.length)}${RESULTS_SUFFIX}`;

/** Runs the promptfoo CLI over one compiled configuration; exit 100 is a failed run, not an error. */
export const runEvalConfig = async (
  request: EvalsRunRequest,
  dependencies: EvalsDependencies,
): Promise<EvalsRunReceipt> => {
  assertConfigPath(request.configPath, dependencies.temporaryDirectory);
  const resultsPath = resultsPathFor(request.configPath);
  const result = await dependencies.executor({
    args: [
      'eval',
      '-c',
      request.configPath,
      '-o',
      resultsPath,
      '--no-cache',
      '--no-write',
      '--no-table',
      '--no-progress-bar',
    ],
    command: join(dependencies.agentsRoot, 'node_modules/.bin/promptfoo'),
    cwd: dependencies.agentsRoot,
  });
  if (result.code !== 0 && result.code !== PROMPTFOO_FAILURE_EXIT_CODE) {
    const rendered = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new CliError(`promptfoo eval failed: ${rendered.slice(-400) || `exit ${result.code}`}`);
  }
  return {
    configPath: request.configPath,
    exitCode: result.code,
    outcome: result.code === 0 ? 'passed' : 'failed',
    resultsPath,
  };
};

export const runBody = (dependencies: EvalsDependencies): CommandBody<unknown> => ({
  arity: [1, 1],
  positionals: '<config-json-path-under-os-tempdir>',
  renderText: (data) => JSON.stringify(data, null, 2),
  run: async (input) => {
    const request: EvalsRunRequest = { configPath: input.positionals[0] ?? '' };
    return runEvalConfig(request, dependencies);
  },
  summary: 'Run the promptfoo CLI over one compiled configuration.',
});
