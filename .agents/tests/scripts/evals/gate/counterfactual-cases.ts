import { describe, expect, test } from 'bun:test';
import { planCounterfactual } from '../../../../scripts/evals/gate/counterfactual.js';
import type { CommandResult, CommandSpec } from '../../../../utils/contracts.js';

interface CasesContext {
  readonly document: string;
  readonly join: (...parts: string[]) => string;
  readonly makeHarness: (options: {
    readonly overrides: (spec: CommandSpec) => CommandResult | undefined;
  }) => Harness;
  readonly receipt: string;
  readonly record: (
    paths: readonly string[],
    options: Record<string, never>,
    deps: never,
  ) => Promise<number>;
  readonly set: string;
}

interface Harness {
  readonly deps: unknown;
  readonly files: Map<string, string>;
  readonly output: string[];
}

export const FACT = 'The mode flag is set to `gamma-mode` for every run of the tool.';
const POOL = 'Pool values are `alpha`, `bravo`, `charlie`, `delta`, `echo` and `foxtrot` here.';
export const HEAD_TEXT = `${POOL}\n${FACT}`;
export const CF_SET = JSON.stringify({
  queries: [
    { evidence: FACT, id: 't1', split: 'train' },
    { id: 't2', split: 'train' },
    { id: 'v1', split: 'validation' },
  ],
});

const flip = (letter: string): string => (letter === 'A' ? 'B' : 'A');

// Scripts git HEAD and the reader batch run: the after side answers like the baseline or wrongly.
// Each batch run draws the next seed, as the record check's single retry does.
export const counterfactualOverrides = (
  seed: number,
  files: () => Map<string, string>,
  afterCorrect: boolean,
) => {
  let runs = 0;
  return (spec: CommandSpec): CommandResult | undefined => {
    if (spec.command === 'git') {
      return { code: 0, stderr: '', stdout: HEAD_TEXT };
    }
    if (!spec.args.includes('batch')) {
      return undefined;
    }
    const expected = planCounterfactual(HEAD_TEXT, [FACT], seed + runs).probes[0]?.expected ?? 'A';
    runs += 1;
    const row = (letter: string): string =>
      JSON.stringify({ answer: letter, query_id: 'cf-1', run: 1 });
    files().set('/work/cf-before.answers.jsonl', row(expected));
    files().set('/work/cf-after.answers.jsonl', row(afterCorrect ? expected : flip(expected)));
    return { code: 0, stderr: '', stdout: '' };
  };
};

const ROOT = '/agents';
const SEED_MS = new Date('2026-11-14T18:00:00.000Z').getTime() % 4294967296;

export const registerCounterfactualTests = (context: CasesContext): void => {
  const cfHarness = (afterCorrect: boolean): Harness => {
    const harness: Harness = context.makeHarness({
      overrides: counterfactualOverrides(SEED_MS, () => harness.files, afterCorrect),
    });
    harness.files.set(context.join(ROOT, context.set), CF_SET);
    harness.files.set(context.join(ROOT, context.document), `${POOL}\n\n${FACT}\n\nExtra line.`);
    return harness;
  };

  describe('counterfactual check', () => {
    test.each([
      [true, 0],
      [false, 1],
    ])('with after-edit answers correct=%p record exits %p', async (afterCorrect, code) => {
      const harness = cfHarness(afterCorrect);

      expect(await context.record([context.document], {}, harness.deps as never)).toBe(code);

      const receipt = harness.files.get(context.join(ROOT, context.receipt)) ?? '';
      expect(receipt.includes(`"seed": ${SEED_MS}`)).toBe(afterCorrect);
      expect(harness.output.join('').includes('Counterfactual probes regressed')).toBe(
        !afterCorrect,
      );
    });
  });
};
