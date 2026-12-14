/**
 * content-writer-finish.ts - the owned closeout checks for one content edit, measured through the
 * loom engine.
 *
 * Every check this closeout owns is a loom lane measurement. The notice lane reads the prose cues
 * and the hidden characters a draft carries; the guard lane reads the reflow invariants and the line
 * budget the same draft must stay inside. The script imports those lanes and reports their findings,
 * so it no longer spawns three sibling scripts and its measurement cannot drift from the engine the
 * rest of the repository is measured by.
 *
 * Usage: bun <agents-root>/scripts/content-writer/content-writer-finish.ts finish <path>...
 * Reads only; no check in this script writes to any edited path.
 */

import type { CommandBody, CommandDeclaration } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { runMain } from '../../utils/cli/index.js';
import { optionSet } from '../../utils/cli/options.js';
import { type FileSystem, nodeFileSystem, readText } from '../../utils/filesystem.js';
import { guardLane, noticeLane } from '../evals/lanes.js';

export interface FinishBodyDependencies {
  readonly fileSystem: FileSystem;
}

export interface FinishCheck {
  readonly detail: string;
  readonly name: 'reflow' | 'sanitize' | 'prose-cues';
  readonly status: 'failed' | 'passed';
}

export interface FinishReport {
  readonly checked: readonly string[];
  readonly checks: readonly FinishCheck[];
  readonly exitCode: number;
}

/** The prefix the notice lane gives every hidden-character finding. */
const HIDDEN_PREFIX = 'hidden-character: ';

/** The prefixes the guard lane gives the two reflow-side structural findings. */
const REFLOW_PREFIXES: readonly string[] = ['reflow-invariant: ', 'line-limit: '];

const detailOf = (findings: readonly string[], empty: string): string =>
  findings.length === 0 ? empty : findings.join(' ');

const isHidden = (finding: string): boolean => finding.startsWith(HIDDEN_PREFIX);

const isProseCue = (finding: string): boolean => !isHidden(finding);

const isReflow = (finding: string): boolean =>
  REFLOW_PREFIXES.some((prefix) => finding.startsWith(prefix));

/**
 * The three checks the closeout owns, each measured by the lane that owns it.
 *
 * The notice lane produces both the prose-cue lines and the hidden-character lines, so those two
 * checks split one measurement by the class each one reports, and the guard lane's reflow-side
 * findings are the third. Splitting one measurement is what keeps the checks from disagreeing.
 */
const checksFor = (text: string): readonly FinishCheck[] => {
  const notice = noticeLane(text).findings;
  const guard = guardLane(text).findings;
  return [
    {
      detail: detailOf(notice.filter(isProseCue), 'No prose cue flagged a line.'),
      name: 'prose-cues',
      status: notice.some(isProseCue) ? 'failed' : 'passed',
    },
    {
      detail: detailOf(guard.filter(isReflow), 'No residual over-limit line reported.'),
      name: 'reflow',
      status: guard.some(isReflow) ? 'failed' : 'passed',
    },
    {
      detail: detailOf(notice.filter(isHidden), 'No hidden character to strip.'),
      name: 'sanitize',
      status: notice.some(isHidden) ? 'failed' : 'passed',
    },
  ];
};

const checksForTarget = async (
  target: string,
  fileSystem: FileSystem,
): Promise<readonly FinishCheck[]> => checksFor(await readText(fileSystem, target));

export const finishContentEdit = async (
  targets: readonly string[],
  fileSystem: FileSystem,
): Promise<FinishReport> => {
  const checked: string[] = [];
  const checks: FinishCheck[] = [];
  for (const target of targets) {
    if (!(await fileSystem.exists(target))) {
      throw new CliError(`Finish target does not exist: ${target}`);
    }
    checked.push(target);
    checks.push(...(await checksForTarget(target, fileSystem)));
  }
  return { checked, checks, exitCode: checks.some((check) => check.status !== 'passed') ? 1 : 0 };
};

/** The command body: the same checks with the filesystem the caller injects. */
export const finishBody = (dependencies: FinishBodyDependencies): CommandBody<FinishReport> => ({
  arity: [1, Number.POSITIVE_INFINITY],
  options: {
    ...optionSet(['report']),
  },
  positionals: '<path>...',
  renderText: (report) =>
    [
      ...report.checks.map((check) => `${check.status} ${check.name}: ${check.detail}`),
      `finish: ${report.exitCode === 0 ? 'ready' : 'blocked'} over ${report.checked.length} target(s)`,
    ].join('\n'),
  run: async (input) => finishContentEdit(input.positionals, dependencies.fileSystem),
  summary: 'Run the loom lane closeout checks over one content edit.',
});

const command: CommandDeclaration<FinishReport> = {
  commands: { finish: finishBody({ fileSystem: nodeFileSystem }) },
  script: 'scripts/content-writer/content-writer-finish.ts',
  summary: 'Run the loom lane closeout checks over one content edit.',
};

void runMain(command, import.meta.main);
