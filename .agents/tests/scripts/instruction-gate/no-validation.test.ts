import { describe, expect, test } from 'bun:test';

const { decide } = await import('../../../scripts/instruction-gate/index.js');
const { policyProblems } = await import('../../../scripts/instruction-gate/policy.js');

const baseline = { trainPassed: ['t1'], validationPassed: 2 };
const noValidation = {
  trainFailed: [],
  trainPassed: ['t1'],
  validationPassed: 0,
  validationTotal: 0,
};
const lostValidation = { ...noValidation, validationTotal: 3 };

describe('a set with no validation probes', () => {
  test('is not held to the earlier held-out count', () => {
    expect(decide(noValidation, baseline, { fingerprintChanged: false }).accepted).toBe(true);
    expect(policyProblems(noValidation, baseline, [], undefined).problems).toEqual([]);
  });

  test('a set that still has validation probes may not lose a pass', () => {
    expect(decide(lostValidation, baseline, { fingerprintChanged: false }).accepted).toBe(false);
    expect(policyProblems(lostValidation, baseline, [], undefined).problems).toHaveLength(1);
  });
});
