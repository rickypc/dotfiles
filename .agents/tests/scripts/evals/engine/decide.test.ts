import { describe, expect, test } from 'bun:test';
import {
  type Baseline,
  decide,
  type Measurement,
  NO_MEASUREMENT,
  type PerProbePolicy,
  policyProblems,
  sameIds,
  unanimousDecision,
} from '../../../../scripts/evals/engine/decide.js';

const measure = (passed: string[], failed: string[], valid = 1, total = 2): Measurement => ({
  trainFailed: failed,
  trainPassed: passed,
  validationPassed: valid,
  validationTotal: total,
});
const base: Baseline = { trainPassed: ['a', 'b'], validationPassed: 1 };
const plain = { fingerprintChanged: false };

describe('decide', () => {
  test('the first measurement becomes the baseline', () => {
    expect(decide(measure(['a'], []), null, plain)).toEqual({
      accepted: true,
      decision: 'baseline',
      problems: [],
    });
  });

  test('a changed answerer needs a written rebaseline reason', () => {
    const changed = { fingerprintChanged: true };
    expect(decide(measure(['a', 'b'], []), base, changed).accepted).toBe(false);
    expect(decide(measure(['a', 'b'], []), base, { ...changed, rebaselineReason: 'new' })).toEqual({
      accepted: true,
      decision: 'rebaseline',
      problems: [],
    });
  });

  test('a lost per-probe pass is rejected, a gained one improves', () => {
    expect(decide(measure(['a'], ['b']), base, plain).problems).toEqual([
      'Train probe b passed at baseline and now fails.',
    ]);
    expect(decide(measure(['a', 'b', 'c'], []), base, plain).decision).toBe('improved');
  });

  test('aggregate mode compares totals', () => {
    const aggregate = { ...plain, aggregate: true };
    expect(decide(measure(['x'], ['y']), base, aggregate).problems).toEqual([
      'Train score fell from 2 to 1 passing probes.',
    ]);
    expect(decide(measure(['x', 'y', 'z'], []), base, aggregate).decision).toBe('improved');
    expect(decide(measure(['x', 'y'], ['q']), base, aggregate).accepted).toBe(false);
  });

  test('held-out validation may not lose a pass but a gain improves', () => {
    expect(decide(measure(['a', 'b'], [], 0), base, plain).problems).toEqual([
      'Held-out validation fell from 1 to 0 passing probes.',
    ]);
    expect(decide(measure(['a', 'b'], [], 2), base, plain).decision).toBe('improved');
    expect(decide(measure(['a', 'b'], [], 0, 0), base, plain).decision).toBe('perfect');
  });

  test('an equal result with failing probes needs an allow-equal reason', () => {
    const equal = measure(['a', 'b'], ['c']);
    expect(decide(equal, base, plain).problems[0]).toContain('did not improve');
    expect(decide(equal, base, { ...plain, allowEqualReason: 'why' }).decision).toBe(
      'allowed-equal',
    );
  });

  test('a protected core turns a non-core loss into a swap', () => {
    const swap = measure(['a', 'c'], ['b']);
    expect(decide(swap, base, { ...plain, core: ['a'], swapReason: 'ok' }).decision).toBe('swap');
    expect(decide(swap, base, { ...plain, core: ['b'] }).problems[0]).toContain('Core train probe');
  });

  test('a carry policy accepts only without problems and ignores the measurement', () => {
    expect(decide(NO_MEASUREMENT, null, { ...plain, carry: [] })).toEqual({
      accepted: true,
      decision: 'guard-only',
      problems: [],
    });
    expect(decide(NO_MEASUREMENT, base, { ...plain, carry: ['stop'] })).toEqual({
      accepted: false,
      problems: ['stop'],
    });
  });
});

describe('policyProblems', () => {
  test('bounds swaps by gains and protects validation', () => {
    expect(policyProblems(measure(['a'], ['b']), base, [], undefined).problems[0]).toContain(
      'needs --allow-swap',
    );
    expect(policyProblems(measure(['a'], ['b']), base, [], 'r').problems[0]).toContain(
      'must not lose more than it gains',
    );
    expect(policyProblems(measure(['a', 'c'], ['b']), base, [], 'r')).toEqual({
      problems: [],
      swapped: true,
    });
    expect(policyProblems(measure(['a', 'b'], [], 0), base, [], undefined).problems).toHaveLength(
      1,
    );
  });
});

test('sameIds ignores order and rejects different sets', () => {
  expect(sameIds(['b', 'a'], ['a', 'b'])).toBe(true);
  expect(sameIds(['a'], ['a', 'b'])).toBe(false);
  expect(sameIds(['a', 'c'], ['a', 'b'])).toBe(false);
});

describe('per-probe policy', () => {
  const probes = (rows: [string, boolean, 'train' | 'validation'][]) =>
    rows.map(([id, passed, split]) => ({ id, passed, split }));
  const perProbe = (overrides: Partial<PerProbePolicy> = {}) => ({
    fingerprintChanged: false,
    perProbe: { matrixChanged: false, requireGain: true, sourceIdentical: false, ...overrides },
  });
  const withProbes = (rows: [string, boolean, 'train' | 'validation'][]): Measurement => ({
    ...NO_MEASUREMENT,
    probes: probes(rows),
  });
  const before = {
    probes: probes([
      ['a', true, 'train'],
      ['b', false, 'validation'],
    ]),
    trainPassed: [],
    validationPassed: 0,
  };

  test('accepts a gain with no regression and reports the split counts', () => {
    const verdict = decide(
      withProbes([
        ['a', true, 'train'],
        ['b', true, 'validation'],
      ]),
      before,
      perProbe(),
    );
    expect(verdict).toMatchObject({
      accepted: true,
      decision: 'improved',
      gained: { train: 0, validation: 1 },
      reason: 'Gained 1 queries (train 0, validation 1) with no regressions.',
      regressed: { train: 0, validation: 0 },
    });
  });

  test('refuses a regression, counting a missing probe as a regression', () => {
    const verdict = decide(withProbes([['b', true, 'validation']]), before, perProbe());
    expect(verdict.accepted).toBe(false);
    expect(verdict.problems).toEqual([
      'Regressed 1 previously passing queries (train 1, validation 0).',
    ]);
    expect(verdict.gained).toEqual({ train: 0, validation: 1 });
  });

  test('refuses a hard failure, a changed matrix and an identical source before comparing', () => {
    const candidate = withProbes([['a', true, 'train']]);
    expect(decide(candidate, before, perProbe({ hardFailure: 'broken' })).problems).toEqual([
      'Deterministic check failed: broken',
    ]);
    expect(decide(candidate, before, perProbe({ matrixChanged: true })).problems[0]).toContain(
      'frozen query set changed',
    );
    expect(decide(candidate, before, perProbe({ sourceIdentical: true })).problems).toEqual([
      'The candidate source is identical to the baseline source.',
    ]);
    expect(
      decide(candidate, before, perProbe({ requireGain: false, sourceIdentical: true })).accepted,
    ).toBe(true);
  });

  test('requires a gain unless told otherwise, and names a baseline with no headroom', () => {
    const same = withProbes([
      ['a', true, 'train'],
      ['b', false, 'validation'],
    ]);
    expect(decide(same, before, perProbe()).problems).toEqual([
      'No query newly passes on every run.',
    ]);
    const perfect = { ...before, probes: probes([['a', true, 'train']]) };
    expect(decide(withProbes([['a', true, 'train']]), perfect, perProbe()).problems[0]).toContain(
      'No headroom',
    );
    expect(decide(same, before, perProbe({ requireGain: false }))).toMatchObject({
      accepted: true,
      decision: 'perfect',
      reason: 'Gained 0 queries (train 0, validation 0) with no regressions.',
    });
  });

  test('a first measurement under a per-probe policy is still the baseline', () => {
    expect(decide(withProbes([]), null, perProbe()).decision).toBe('baseline');
  });

  test('treats a baseline with no recorded probes as empty', () => {
    const verdict = decide(
      withProbes([['a', true, 'train']]),
      { trainPassed: [], validationPassed: 0 },
      perProbe(),
    );
    expect(verdict).toMatchObject({ accepted: true, decision: 'improved' });
    expect(
      decide(
        { ...NO_MEASUREMENT },
        { trainPassed: [], validationPassed: 0 },
        perProbe({ requireGain: false }),
      ).accepted,
    ).toBe(true);
  });
});

describe('restore policy', () => {
  test('accepts a rollback only when the source matches the baseline snapshot', () => {
    const baseline: Baseline = { trainPassed: [], validationPassed: 0 };
    expect(
      decide(NO_MEASUREMENT, baseline, { fingerprintChanged: false, restore: { restored: true } }),
    ).toMatchObject({ accepted: true, decision: 'rollback' });
    expect(
      decide(NO_MEASUREMENT, baseline, { fingerprintChanged: false, restore: { restored: false } })
        .problems[0],
    ).toContain('copy the baseline snapshot back');
  });
});

describe('unanimousDecision', () => {
  test('provisional only when every score reaches the required count', () => {
    expect(unanimousDecision([3, 3, 3], 3)).toBe('provisional');
    expect(unanimousDecision([3, 2, 3], 3)).toBe('reject');
    expect(unanimousDecision([], 3)).toBe('provisional');
    expect(unanimousDecision([1, 0], 1)).toBe('reject');
  });
});
