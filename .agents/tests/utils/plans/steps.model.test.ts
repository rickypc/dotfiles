import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as fc from 'fast-check';

mock.module('node:crypto', () => realCrypto);
const { flipCheckbox, parseWorkflowSteps } = await import('../../../utils/plans/steps.js');
const { seedFromPlan } = await import('../../../utils/plans/state.js');
type Mark = ' ' | '-' | 'x';
interface Model {
  marks: Record<string, Mark>;
}
interface Real {
  plan: string;
}
const IDS = ['S1', 'S2', 'S3'];
const step = (id: string): string =>
  `- [ ] ${id} | a.ts | edit | need | none | run git status | exit 0 | red | R-1 | none`;
const PLAN = ['## 3. CHRONOLOGICAL WORKFLOW', '### Phase 1', ...IDS.map(step), '## 4. TOOLS'].join(
  '\n',
);
const marksOf = (plan: string): Record<string, string> =>
  Object.fromEntries(parseWorkflowSteps(plan).steps.map((entry) => [entry.id, entry.mark]));
const agree = (model: Model, real: Real): void => {
  expect(parseWorkflowSteps(real.plan).issues).toEqual([]);
  expect(marksOf(real.plan)).toEqual(model.marks);
  expect(Object.keys(seedFromPlan(real.plan).receipts)).toEqual(
    IDS.filter((id) => model.marks[id] !== ' '),
  );
};
const flip = (id: string, mark: 'x' | '-', reason: string): fc.Command<Model, Real> => ({
  check: () => true,
  run: (model, real) => {
    model.marks[id] = mark;
    real.plan = flipCheckbox(real.plan, id, mark, reason);
    agree(model, real);
  },
  toString: () => `flip(${id},${mark},${reason})`,
});
const commands = [
  fc
    .tuple(fc.constantFrom(...IDS), fc.constantFrom('x' as const, '-' as const))
    .map(([id, mark]) => flip(id, mark, 'because')),
];
describe('step mark model', () => {
  test('any flip sequence keeps parsed marks and seeded receipts equal to the model', async () => {
    await expect(
      fc.assert(
        fc.property(fc.commands(commands, { maxCommands: 20 }), (list) => {
          const setup = (): { model: Model; real: Real } => ({
            model: { marks: { S1: ' ', S2: ' ', S3: ' ' } },
            real: { plan: PLAN },
          });
          fc.modelRun(setup, list);
        }),
      ),
    ).resolves.toBeUndefined();
  });
  test.each([
    ['a skip without a reason', 'S1', '-', ' ', 'needs a reason'],
    ['an unknown step', 'S9', 'x', '', 'was not found'],
  ] as const)('flipCheckbox rejects %s', (_name, id, mark, reason, message) => {
    expect(() => flipCheckbox(PLAN, id, mark, reason)).toThrow(message);
  });
});
