/**
 * The `check` verb: the never-worse guard for one skill.
 *
 * A skill update is accepted only when the held-out trigger rate and the comprehension rate do not
 * drop, the trigger rate stays at or above the floor, and the token count does not grow. The baseline lives in one file per skill,
 * `corpus/skills/<skill>/baseline.json`; the current measurement has the same shape and arrives as
 * `--current <path>`. Rates compare by cross-multiplication, so no rounding decides a verdict.
 */
import type { CommandBody } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import type { FileSystem } from '../../utils/filesystem.js';
export interface CheckData {
  readonly baselinePath: string;
  readonly currentPath: string;
  readonly ok: boolean;
  readonly regressions: readonly string[];
  readonly skill: string;
}
export interface CheckDependencies {
  readonly agentsRoot: string;
  readonly fileSystem: FileSystem;
}
export interface Rate {
  readonly passed: number;
  readonly total: number;
}
export interface Signals {
  readonly comprehension: Rate;
  readonly tokens: number;
  readonly trigger: Rate;
}
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const baselinePathFor = (agentsRoot: string, skill: string): string =>
  `${agentsRoot}/corpus/skills/${skill}/baseline.json`;
const dropped = (baseline: Rate, current: Rate): boolean =>
  current.passed * baseline.total < baseline.passed * current.total;
/** The lowest held-out trigger rate a skill may have, whatever its baseline says. */
export const TRIGGER_FLOOR_PERCENT = 85;
const belowFloor = (rate: Rate): boolean => rate.passed * 100 < TRIGGER_FLOOR_PERCENT * rate.total;
/** Every signal that got worse; an empty list means the update is not worse. */
export const compareSignals = (baseline: Signals, current: Signals): readonly string[] => [
  ...(dropped(baseline.trigger, current.trigger)
    ? [
        `trigger rate dropped from ${baseline.trigger.passed}/${baseline.trigger.total} to ${current.trigger.passed}/${current.trigger.total}`,
      ]
    : []),
  ...(belowFloor(current.trigger)
    ? [
        `trigger rate ${current.trigger.passed}/${current.trigger.total} is below the ${TRIGGER_FLOOR_PERCENT}% floor; rewrite the description so the skill triggers when it should`,
      ]
    : []),
  ...(dropped(baseline.comprehension, current.comprehension)
    ? [
        `comprehension rate dropped from ${baseline.comprehension.passed}/${baseline.comprehension.total} to ${current.comprehension.passed}/${current.comprehension.total}`,
      ]
    : []),
  ...(current.tokens > baseline.tokens
    ? [`tokens grew from ${baseline.tokens} to ${current.tokens}`]
    : []),
];
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const rateOf = (value: unknown, label: string, field: string): Rate => {
  const rate = value as Partial<Rate> | null;
  if (
    !isCount(rate?.passed)
    || !isCount(rate?.total)
    || rate.total === 0
    || rate.passed > rate.total
  ) {
    throw new UsageError(
      `${label}: ${field} needs whole numbers with 0 <= passed <= total and total > 0.`,
    );
  }
  return { passed: rate.passed, total: rate.total };
};
/** Reads one signals file and names the first field that does not fit the shape. */
export const parseSignals = (text: string, label: string): Signals => {
  const parsed = JSON.parse(text) as Partial<Signals> | null;
  if (!isCount(parsed?.tokens) || parsed.tokens === 0) {
    throw new UsageError(`${label}: tokens needs a positive whole number.`);
  }
  return {
    comprehension: rateOf(parsed.comprehension, label, 'comprehension'),
    tokens: parsed.tokens,
    trigger: rateOf(parsed.trigger, label, 'trigger'),
  };
};
/** Compares one skill's current measurement with its baseline file. */
export const checkSkill = async (
  request: { readonly agentsRoot: string; readonly currentPath: string; readonly skill: string },
  fileSystem: FileSystem,
): Promise<CheckData> => {
  if (!SKILL_NAME.test(request.skill)) {
    throw new UsageError(`${request.skill} is not a skill directory name.`);
  }
  const baselinePath = baselinePathFor(request.agentsRoot, request.skill);
  const baseline = parseSignals(await fileSystem.readFile(baselinePath, 'utf8'), baselinePath);
  const current = parseSignals(
    await fileSystem.readFile(request.currentPath, 'utf8'),
    request.currentPath,
  );
  const regressions = compareSignals(baseline, current);
  return {
    baselinePath,
    currentPath: request.currentPath,
    ok: regressions.length === 0,
    regressions,
    skill: request.skill,
  };
};
export const renderCheck = (data: CheckData): string =>
  data.ok
    ? `check ${data.skill}: not worse than its baseline.`
    : `check ${data.skill}: worse than its baseline - ${data.regressions.join('; ')}.`;
export const checkBody = (dependencies: CheckDependencies): CommandBody<CheckData> => ({
  arity: [1, 1],
  options: {
    current: {
      description: 'The current measurement file, in the same shape as the baseline.',
      type: 'string',
    },
  },
  positionals: '<skill>',
  renderText: renderCheck,
  run: async (input) => {
    const currentPath = input.values.current;
    if (typeof currentPath !== 'string' || !currentPath.startsWith('/')) {
      throw new UsageError('check needs --current <absolute-measurement-path>.');
    }
    const data = await checkSkill(
      {
        agentsRoot: input.agentsRoot ?? dependencies.agentsRoot,
        currentPath,
        skill: input.positionals[0] ?? '',
      },
      dependencies.fileSystem,
    );
    if (!data.ok) {
      throw new CliError(renderCheck(data), 1, data);
    }
    return data;
  },
  summary: 'Fail when a skill measurement is worse than its baseline on any of the three signals.',
});
