import { describe, expect, test } from 'bun:test';
import {
  type Baseline,
  decide,
  type Measurement,
  NO_MEASUREMENT,
  policyProblems,
  sameIds,
} from '../../../utils/quality-engine/decide.js';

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
