/**
 * The `measure` and `verify` verbs: the three signals of a skill, from one reader run.
 *
 * `measure <label> <skills...>` runs the held-out trigger lane and the comprehension lane for the
 * named skills and prints their signals. The label `baseline` also records them as the skill's
 * baseline; any other label writes them to the measure folder so `check --current` can read them.
 * `verify` measures every skill once and fails when any is worse than its baseline.
 */
import type { CommandBody } from '../../../utils/cli/declaration.js';
import { CliError } from '../../../utils/cli/errors.js';
import { compareSignals, type Signals } from '../check.js';
import { type ResultRow, signalsOf } from '../signals.js';

export interface MeasureDependencies {
  readonly listSkills: () => Promise<readonly string[]>;
  readonly readBaseline: (skill: string) => Promise<Signals | undefined>;
  readonly readDocument: (skill: string) => Promise<string>;
  readonly rowsFor: (skills: readonly string[], split: Split) => Promise<readonly ResultRow[]>;
  readonly writeBaseline: (skill: string, signals: Signals) => Promise<void>;
  readonly writeReport: (name: string, text: string) => Promise<void>;
  readonly writeSignals: (label: string, skill: string, signals: Signals) => Promise<void>;
}
export interface MeasureReceipt {
  readonly ok: boolean;
  readonly skills: readonly SkillMeasurement[];
}
export interface SkillMeasurement {
  readonly failed: readonly string[];
  readonly regressions: readonly string[];
  readonly signals: Signals;
  readonly skill: string;
  readonly split: Split;
}
export type Split = 'train' | 'validation';
const measurementLine = ({
  failed,
  regressions,
  signals,
  skill,
  split,
}: SkillMeasurement): string => {
  if (split === 'train') {
    const own = `${skill} train trigger ${signals.trigger.passed}/${signals.trigger.total}`;
    return failed.length > 0 ? `${own}\n  failed: ${failed.join(' ')}` : own;
  }
  const base = `${skill} trigger ${signals.trigger.passed}/${signals.trigger.total} comprehension ${signals.comprehension.passed}/${signals.comprehension.total} tokens ${signals.tokens}`;
  const lines = [base];
  if (failed.length > 0) {
    lines.push(`  failed: ${failed.join(' ')}`);
  }
  if (regressions.length > 0) {
    lines.push(`  worse than the baseline: ${regressions.join('; ')}`);
  }
  return lines.join('\n');
};

/** The skill a reader picked, read from its answer; `none` when the answer names no skill. */
const pickedSkill = (row: ResultRow): string =>
  /"skill_name":"([^"]*)"/u.exec(row.response?.output ?? '')?.[1] ?? 'none';

/** The id of a failed test; a train run adds the skill the reader picked, to show who took it. */
const failedLabel = (row: ResultRow, training: boolean): string => {
  const id = row.testCase.description.split('/').slice(2).join('/');
  return training ? `${id}(picked:${pickedSkill(row)})` : id;
};

/** A train run records nothing; the label `baseline` writes the baseline, any other label a file. */
const recordSignals = async (
  dependencies: MeasureDependencies,
  request: { readonly label?: string; readonly skill: string; readonly training: boolean },
  signals: Signals,
): Promise<void> => {
  if (request.training) {
    return;
  }
  if (request.label === 'baseline') {
    await dependencies.writeBaseline(request.skill, signals);
  } else if (request.label !== undefined) {
    await dependencies.writeSignals(request.label, request.skill, signals);
  }
};

export const renderMeasure = (receipt: MeasureReceipt): string =>
  receipt.skills.map(measurementLine).join('\n');

const skillOf = (row: ResultRow): string | undefined => row.testCase.description.split('/')[1];

/** Runs the reader once for every named skill and totals each skill's rows into its signals. */
export const measureSkills = async (
  skills: readonly string[],
  dependencies: MeasureDependencies,
  label?: string,
  split: Split = 'validation',
): Promise<MeasureReceipt> => {
  const rows = await dependencies.rowsFor(skills, split);
  const training = split === 'train';
  const measurements: SkillMeasurement[] = [];
  for (const skill of skills) {
    const own = rows.filter((row) => skillOf(row) === skill);
    const signals = signalsOf(own, await dependencies.readDocument(skill));
    const baseline =
      label === 'baseline' || training ? undefined : await dependencies.readBaseline(skill);
    await recordSignals(dependencies, { label, skill, training }, signals);
    measurements.push({
      failed: own.filter((row) => !row.success).map((row) => failedLabel(row, training)),
      regressions: baseline === undefined ? [] : compareSignals(baseline, signals),
      signals,
      skill,
      split,
    });
  }
  return {
    ok: measurements.every((entry) => entry.regressions.length === 0),
    skills: measurements,
  };
};

export const measureBody = (dependencies: MeasureDependencies): CommandBody<MeasureReceipt> => ({
  arity: [2, 64],
  options: {
    train: {
      description:
        'Run the train trigger queries only and list the failed ids; nothing is recorded.',
      type: 'boolean',
    },
  },
  positionals: '<label> <skill...>',
  renderText: renderMeasure,
  run: async (input) => {
    const [label = '', ...skills] = input.positionals;
    const receipt = await measureSkills(
      skills,
      dependencies,
      label,
      input.values.train === true ? 'train' : 'validation',
    );
    await dependencies.writeReport(label, renderMeasure(receipt));
    return receipt;
  },
  summary:
    'Measure the trigger, comprehension and token signals of skills; the label baseline records the baseline, any other label writes <tmpdir>/agents-measure/<label>-<skill>.json, and every run writes its printed report to <tmpdir>/agents-measure/<label>.txt (verify.txt for verify).',
});

export const verifyBody = (dependencies: MeasureDependencies): CommandBody<MeasureReceipt> => ({
  arity: [0, 0],
  renderText: renderMeasure,
  run: async () => {
    const receipt = await measureSkills(await dependencies.listSkills(), dependencies);
    await dependencies.writeReport('verify', renderMeasure(receipt));
    if (!receipt.ok) {
      throw new CliError(renderMeasure(receipt), 1, receipt);
    }
    return receipt;
  },
  summary: 'Measure every skill once and fail when any is worse than its baseline.',
});
