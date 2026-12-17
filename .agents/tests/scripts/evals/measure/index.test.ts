import { describe, expect, test } from 'bun:test';
import type { Signals } from '../../../../scripts/evals/check.js';
import {
  type MeasureDependencies,
  measureBody,
  measureSkills,
  renderMeasure,
  verifyBody,
} from '../../../../scripts/evals/measure/index.js';
import type { ResultRow } from '../../../../scripts/evals/signals.js';
import { CliError } from '../../../../utils/cli/errors.js';

const row = (skill: string, name: string, success: boolean): ResultRow => ({
  success,
  testCase: { description: `trigger/${skill}/${name}` },
});
const BASELINE: Signals = {
  comprehension: { passed: 1, total: 1 },
  tokens: 10,
  trigger: { passed: 9, total: 10 },
};
const dependenciesFor = (rows: readonly ResultRow[], baseline: Signals | undefined = BASELINE) => {
  const baselines: [string, Signals][] = [];
  const written: [string, string, Signals][] = [];
  const reports: [string, string][] = [];
  const splits: string[] = [];
  const dependencies: MeasureDependencies = {
    listSkills: async () => ['alpha', 'beta'],
    readBaseline: async () => baseline,
    readDocument: async () => 'x'.repeat(40),
    rowsFor: async (_skills, split) => {
      splits.push(split);
      return rows;
    },
    writeBaseline: async (skill, signals) => {
      baselines.push([skill, signals]);
    },
    writeReport: async (name, text) => {
      reports.push([name, text]);
    },
    writeSignals: async (label, skill, signals) => {
      written.push([label, skill, signals]);
    },
  };
  return { baselines, dependencies, reports, splits, written };
};

const triggerRows = (skill: string, passed: number, total: number): ResultRow[] =>
  Array.from({ length: total }, (_, index) =>
    row(skill, `validation-${String(index + 1).padStart(2, '0')}`, index < passed),
  );
const ROWS = [...triggerRows('alpha', 9, 10), ...triggerRows('beta', 9, 10)];
describe('measureSkills', () => {
  test('totals the rows of each skill and lists the failed probes', async () => {
    const { dependencies } = dependenciesFor(ROWS);
    const receipt = await measureSkills(['alpha', 'beta'], dependencies);
    expect(receipt.skills.map((entry) => entry.skill)).toEqual(['alpha', 'beta']);
    expect(receipt.skills[0]?.failed).toEqual(['validation-10']);
    expect(receipt.skills[0]?.signals.tokens).toBe(10);
  });
  test('records the baseline when the label is baseline', async () => {
    const { baselines, dependencies, written } = dependenciesFor(ROWS);
    await measureSkills(['alpha'], dependencies, 'baseline');
    expect(baselines.map(([skill]) => skill)).toEqual(['alpha']);
    expect(written).toEqual([]);
  });
  test('writes the signals under any other label and compares them to the baseline', async () => {
    const { baselines, dependencies, written } = dependenciesFor(ROWS);
    const receipt = await measureSkills(['alpha'], dependencies, 'after');
    expect(written.map(([label, skill]) => `${label}/${skill}`)).toEqual(['after/alpha']);
    expect(baselines).toEqual([]);
    expect(receipt.ok).toBe(true);
  });
  test('reports a skill that is worse than its baseline', async () => {
    const { dependencies } = dependenciesFor(triggerRows('alpha', 5, 10));
    const receipt = await measureSkills(['alpha'], dependencies);
    expect(receipt.ok).toBe(false);
    expect(renderMeasure(receipt)).toContain('worse than the baseline');
  });
  test('has no regression to report when the skill has no baseline', async () => {
    const { dependencies } = dependenciesFor(ROWS, undefined);
    expect((await measureSkills(['alpha'], dependencies)).ok).toBe(true);
  });
});
describe('a train run', () => {
  test('asks for the train split and records nothing', async () => {
    const { baselines, dependencies, splits, written } = dependenciesFor(
      [row('alpha', 'train-01', false)],
      undefined,
    );
    const receipt = await measureSkills(['alpha'], dependencies, 'tune', 'train');
    expect(splits).toEqual(['train']);
    expect(receipt.skills[0]?.failed).toEqual(['train-01(picked:none)']);
    expect(receipt.skills[0]?.split).toBe('train');
    expect(baselines).toEqual([]);
    expect(written).toEqual([]);
  });
  test('names the skill the reader picked for each failed train query', async () => {
    const taken: ResultRow = {
      response: { output: '{"skill_name":"other-skill"}' },
      success: false,
      testCase: { description: 'trigger/alpha/train-02' },
    };
    const { dependencies } = dependenciesFor([taken], undefined);
    const receipt = await measureSkills(['alpha'], dependencies, 'tune', 'train');
    expect(receipt.skills[0]?.failed).toEqual(['train-02(picked:other-skill)']);
  });
  test('the measure verb takes a --train flag', async () => {
    const { dependencies, splits } = dependenciesFor(ROWS);
    const trained = { positionals: ['tune', 'alpha'], values: { train: true } } as never;
    await measureBody(dependencies).run(trained, {} as never);
    expect(splits).toEqual(['train']);
  });
});
describe('renderMeasure', () => {
  test('prints one line per skill with its three signals', () => {
    const text = renderMeasure({
      ok: true,
      skills: [
        { failed: [], regressions: [], signals: BASELINE, skill: 'alpha', split: 'validation' },
      ],
    });
    expect(text).toBe('alpha trigger 9/10 comprehension 1/1 tokens 10');
  });
  test('prints the train failures of a train run without the other signals', () => {
    const train = { ...BASELINE, trigger: { passed: 1, total: 2 } };
    expect(
      renderMeasure({
        ok: true,
        skills: [
          { failed: ['train-02'], regressions: [], signals: train, skill: 'alpha', split: 'train' },
          { failed: [], regressions: [], signals: train, skill: 'beta', split: 'train' },
        ],
      }),
    ).toBe('alpha train trigger 1/2\n  failed: train-02\nbeta train trigger 1/2');
  });
});
describe('measure verbs', () => {
  const input = (positionals: string[]) => ({ positionals, values: {} }) as never;
  test('measure takes a label then skills', async () => {
    const { dependencies, reports, written } = dependenciesFor(ROWS);
    const receipt = await measureBody(dependencies).run(input(['after', 'alpha']), {} as never);
    expect(receipt.skills).toHaveLength(1);
    expect(written).toHaveLength(1);
    expect(reports.map(([name]) => name)).toEqual(['after']);
  });
  test('verify measures every skill and passes when none is worse', async () => {
    const { dependencies, reports } = dependenciesFor(ROWS);
    const receipt = await verifyBody(dependencies).run(input([]), {} as never);
    expect(receipt.skills.map((entry) => entry.skill)).toEqual(['alpha', 'beta']);
    expect(reports.map(([name]) => name)).toEqual(['verify']);
  });
  test('verify fails with the receipt when a skill is worse', async () => {
    const { dependencies } = dependenciesFor(triggerRows('alpha', 1, 10));
    const failed = verifyBody(dependencies).run(input([]), {} as never);
    expect(failed).rejects.toBeInstanceOf(CliError);
  });
});
