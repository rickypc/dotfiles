import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realDecide from '../../../../scripts/evals/engine/decide.js';
import * as realSeal from '../../../../scripts/evals/engine/seal.js';
import type { Receipt, Target } from '../../../../scripts/evals/engine/target.js';

mock.module('node:crypto', () => realCrypto);
mock.module('../../../../scripts/evals/engine/decide.js', () => realDecide);
mock.module('../../../../scripts/evals/engine/seal.js', () => realSeal);

const {
  baselineOf,
  carriedReceipt,
  carryProblems,
  fingerprintMatches,
  judge,
  parseReceipt,
  receiptFor,
  receiptSealed,
  receiptText,
  recordedProblems,
  unreadableReceipt,
  withProblems,
  wireFields,
} = await import('../../../../scripts/evals/engine/target.js');

const sha = (text: string): string => `h:${text.length}`;
const reader = { bundleSha256: 'b', maxNewTokens: 1, modelRevision: 'm', readerVersion: 'v' };
const measurement = {
  trainFailed: [],
  trainPassed: ['a', 'b'],
  validationPassed: 1,
  validationTotal: 1,
};
const target: Target = {
  answerer: reader,
  policy: {},
  probeSet: { path: 'set.json', sha256: 'set' },
  subject: { path: 'doc.md', sha256: 'doc' },
};
const previous: Receipt = receiptFor(target, measurement, undefined, 'baseline', sha);

describe('receiptFor and judge', () => {
  test('seals the shared fields, carries evidence, and reasons only reasoned decisions', () => {
    const evidence = { counterfactual: { probes: 1, seed: 2 } };
    const receipt = receiptFor(
      { ...target, evidence, policy: { rebaselineReason: 'why' } },
      measurement,
      previous,
      'rebaseline',
      sha,
    );
    expect(receipt).toMatchObject({
      baseline: { trainPassed: ['a', 'b'], validationPassed: 1 },
      counterfactual: { probes: 1, seed: 2 },
      document: 'doc.md',
      documentSha256: 'doc',
      reason: 'why',
      schema: 2,
      setPath: 'set.json',
      setSha256: 'set',
    });
    expect(previous.reason).toBe('');
    expect(previous.baseline).toBeNull();
    expect(baselineOf(undefined)).toBeNull();
  });

  test('judge rebaselines on a changed answerer or evidence only', () => {
    expect(judge(target, measurement, previous).decision).toBe('perfect');
    expect(judge(target, measurement, undefined).decision).toBe('baseline');
    expect(
      judge({ ...target, answerer: { ...reader, readerVersion: 'w' } }, measurement, previous)
        .accepted,
    ).toBe(false);
    expect(judge({ ...target, evidenceChanged: true }, measurement, previous).accepted).toBe(false);
    expect(
      judge({ ...target, policy: { allowEqualReason: 'x' } }, measurement, previous).decision,
    ).toBe('perfect');
  });

  test('withProblems keeps an accepted verdict clean and rejects with added problems', () => {
    const accepted = judge(target, measurement, previous);
    expect(withProblems(accepted, [])).toBe(accepted);
    expect(withProblems(accepted, ['bad'])).toEqual({ accepted: false, problems: ['bad'] });
  });
});

describe('recordedProblems', () => {
  const expected = { aggregate: false, fingerprint: reader, ids: ['a', 'b'] };

  test('accepts an untouched receipt', () => {
    expect(recordedProblems(previous, expected, sha)).toEqual([]);
  });

  test('reports a hand edit, a different reader, and a different probe set', () => {
    const problems = recordedProblems(
      { ...previous, measurement: { ...measurement, trainPassed: ['a'] } },
      { ...expected, fingerprint: { ...reader, bundleSha256: 'z' } },
      sha,
    );
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('edited by hand');
  });

  test('reports a recorded result a fresh decision would reject and a missing reason', () => {
    const worse = receiptFor(
      { ...target, policy: { allowEqualReason: 'r' } },
      { ...measurement, trainFailed: ['b'], trainPassed: ['a'] },
      previous,
      'improved',
      sha,
    );
    expect(recordedProblems(worse, { ...expected, ids: ['a', 'b'] }, sha)[0]).toContain(
      'Recorded result is worse',
    );
    const bare = { ...receiptFor(target, measurement, previous, 'swap', sha), reason: ' ' };
    expect(recordedProblems(bare, expected, sha).join('\n')).toContain(
      'The swap decision has no recorded reason.',
    );
  });
});

describe('carry', () => {
  test('refuses without a prior receipt, a changed set, or a changed reader', () => {
    expect(carryProblems(undefined, 'set', reader)).toHaveLength(1);
    expect(carryProblems(previous, 'other', { ...reader, modelRevision: 'x' })).toHaveLength(2);
    expect(carryProblems(previous, 'set', reader)).toEqual([]);
  });

  test('carries the prior measurement over a rewritten subject', () => {
    const carried = carriedReceipt(previous, 'new-doc', sha);
    expect(carried).toMatchObject({
      decision: 'guard-only',
      documentSha256: 'new-doc',
      reason: '',
    });
    expect(carried.measurement).toEqual(previous.measurement);
    expect(fingerprintMatches(carried.fingerprint, reader)).toBe(true);
  });
});

describe('schema 2 wire layout', () => {
  const evidenced = receiptFor(
    { ...target, evidence: { counterfactual: { probes: 1, seed: 2 }, runId: 'r1' } },
    measurement,
    undefined,
    'baseline',
    sha,
  );

  test('stores the target record and round-trips through the text form', () => {
    const stored = JSON.parse(receiptText(evidenced)) as Record<string, unknown>;
    expect(stored).toMatchObject({
      answerer: reader,
      evidence: { counterfactual: { probes: 1, seed: 2 }, runId: 'r1' },
      policy: { decision: 'baseline', reason: '' },
      probeSet: { path: 'set.json', sha256: 'set' },
      schema: 2,
      subject: { path: 'doc.md', sha256: 'doc' },
    });
    expect(stored.document).toBeUndefined();
    expect(parseReceipt(receiptText(evidenced))).toEqual(evidenced);
    expect(receiptSealed(evidenced, sha)).toBe(true);
  });

  test('omits empty evidence and detects an edited field', () => {
    expect(wireFields(previous)).not.toHaveProperty('evidence');
    expect(receiptSealed({ ...evidenced, reason: 'edited' }, sha)).toBe(false);
  });

  test('rejects the retired schema 1 layout and says why', () => {
    const legacy = JSON.stringify({ ...previous, schema: 1 });
    expect(parseReceipt(legacy)).toBeUndefined();
    expect(unreadableReceipt(legacy, 'r.json')).toContain('retired schema 1');
    expect(unreadableReceipt(undefined, 'r.json')).toBe(
      'No valid receipt at r.json; run record where a GPU adapter exists.',
    );
    expect(unreadableReceipt('{"schema": 3}', 'r.json')).toContain('No valid receipt');
  });

  test('rejects malformed or unknown input', () => {
    const stored = JSON.parse(receiptText(evidenced)) as Record<string, unknown>;
    expect(parseReceipt('not json')).toBeUndefined();
    expect(parseReceipt('[1]')).toBeUndefined();
    expect(parseReceipt('null')).toBeUndefined();
    expect(parseReceipt('{"schema":3}')).toBeUndefined();
    expect(parseReceipt(JSON.stringify({ ...stored, subject: undefined }))).toBeUndefined();
    expect(parseReceipt(JSON.stringify({ ...stored, probeSet: 1 }))).toBeUndefined();
    expect(parseReceipt(JSON.stringify({ ...stored, policy: null }))).toBeUndefined();
    expect(parseReceipt(JSON.stringify({ ...stored, measurement: undefined }))).toBeUndefined();
    expect(parseReceipt(JSON.stringify({ ...stored, answerer: 'x' }))).toBeUndefined();
    expect(
      parseReceipt(JSON.stringify({ ...stored, policy: { decision: 1, reason: '' } })),
    ).toBeUndefined();
    expect(
      parseReceipt(JSON.stringify({ ...stored, policy: { decision: 'baseline' } })),
    ).toBeUndefined();
    const { evidence: _evidence, ...bare } = stored;
    expect(parseReceipt(JSON.stringify(bare))?.runId).toBeUndefined();
  });
});
