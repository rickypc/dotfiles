import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as fc from 'fast-check';

mock.module('node:crypto', () => realCrypto);
const { seedFromPlan, recordAttempt, recordCap, recordCheckpoint, recordDeviation, recordReceipt } =
  await import('../../../utils/plans/state.js');
interface Model {
  attempts: Record<string, number>;
  caps: Record<string, { planned: number; used: number }>;
  checkpoints: number;
  deviations: string[];
  receipts: Record<string, string>;
}
interface Real {
  state: ReturnType<typeof seedFromPlan>;
}
const PLAN = '## 3. CHRONOLOGICAL WORKFLOW\n### Phase 1\n';
const stepId = fc.constantFrom('S1', 'S2', 'S3');
const capId = fc.constantFrom('PD-1', 'PD-2');
const deviationClass = fc.constantFrom('contradiction', 'env-fact', 'noise-retry');
const noteText = fc.stringMatching(/^[a-z]{1,8}$/u);
const sameAsModel = (model: Model, real: Real): void => {
  expect(real.state.attempts).toEqual(model.attempts);
  expect(real.state.caps.length).toBe(Object.keys(model.caps).length);
  expect(real.state.checkpoints.length).toBe(model.checkpoints);
  expect(real.state.deviations.map((entry) => entry.note)).toEqual(model.deviations);
  expect(Object.keys(real.state.receipts)).toEqual(Object.keys(model.receipts));
};
const attempt = (id: string): fc.Command<Model, Real> => ({
  check: () => true,
  run: (model, real) => {
    model.attempts[id] = (model.attempts[id] ?? 0) + 1;
    real.state = recordAttempt(real.state, id);
    sameAsModel(model, real);
  },
  toString: () => `attempt(${id})`,
});
const cap = (id: string, planned: number, used: number): fc.Command<Model, Real> => ({
  check: () => true,
  run: (model, real) => {
    model.caps[id] = { planned, used };
    real.state = recordCap(real.state, id, planned, used);
    sameAsModel(model, real);
    expect(real.state.caps.find((entry) => entry.id === id)?.used).toBe(used);
  },
  toString: () => `cap(${id},${planned},${used})`,
});
const checkpoint = (next: string): fc.Command<Model, Real> => ({
  check: () => true,
  run: (model, real) => {
    model.checkpoints += 1;
    real.state = recordCheckpoint(real.state, { next, phase: 'p', steps: [] });
    sameAsModel(model, real);
  },
  toString: () => `checkpoint(${next})`,
});
const deviation = (name: string, note: string): fc.Command<Model, Real> => ({
  check: () => true,
  run: (model, real) => {
    model.deviations.push(note);
    real.state = recordDeviation(real.state, name, ` ${note} `);
    sameAsModel(model, real);
  },
  toString: () => `deviation(${name},${note})`,
});
const receipt = (id: string): fc.Command<Model, Real> => ({
  check: () => true,
  run: (model, real) => {
    model.receipts[id] = 'run';
    real.state = recordReceipt(real.state, id, { attempts: 1, evidence: 'e', kind: 'run' });
    sameAsModel(model, real);
  },
  toString: () => `receipt(${id})`,
});
const commands = [
  stepId.map(attempt),
  fc.tuple(capId, fc.nat(9), fc.nat(9)).map(([id, planned, used]) => cap(id, planned, used)),
  noteText.map(checkpoint),
  fc.tuple(deviationClass, noteText).map(([name, note]) => deviation(name, note)),
  stepId.map(receipt),
];
describe('plan state model', () => {
  test('any command sequence keeps the real state equal to the model', async () => {
    await expect(
      fc.assert(
        fc.property(fc.commands(commands, { maxCommands: 30 }), (list) => {
          const setup = (): { model: Model; real: Real } => ({
            model: { attempts: {}, caps: {}, checkpoints: 0, deviations: [], receipts: {} },
            real: { state: seedFromPlan(PLAN) },
          });
          fc.modelRun(setup, list);
        }),
      ),
    ).resolves.toBeUndefined();
  });
  test.each(['bogus', ''])('recordDeviation rejects the class %p', (name) => {
    expect(() => recordDeviation(seedFromPlan(PLAN), name, 'note')).toThrow('Deviation class');
  });
  test.each(['', '   '])('recordDeviation rejects the note %p', (note) => {
    expect(() => recordDeviation(seedFromPlan(PLAN), 'env-fact', note)).toThrow('non-empty');
  });
});
