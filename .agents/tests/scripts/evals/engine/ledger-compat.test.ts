import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realDecide from '../../../../scripts/evals/engine/decide.js';
import * as realLedger from '../../../../scripts/evals/engine/ledger.js';
import * as realSeal from '../../../../scripts/evals/engine/seal.js';
import * as realTrain from '../../../../scripts/evals/engine/train/index.js';
import legacyRows from '../../../fixtures/loom-ledgers/review-changes.json' with { type: 'json' };

mock.module('node:crypto', () => realCrypto);
mock.module('../../../../scripts/evals/engine/decide.js', () => realDecide);
mock.module('../../../../scripts/evals/engine/ledger.js', () => realLedger);
mock.module('../../../../scripts/evals/engine/seal.js', () => realSeal);
mock.module('../../../../scripts/evals/engine/train/index.js', () => realTrain);

// The real review-changes ledger copied from evals/ proves the core ledger carries every historical
// row of a training ledger unchanged and that the core decide reproduces the recorded outcomes.
const legacy = legacyRows as unknown as readonly realTrain.LedgerEntry[];
const labelOf = (row: realTrain.LedgerEntry): string =>
  `${row.measurement.skillName}-${row.status}`;
const sealAll = (rows: readonly realTrain.LedgerEntry[]) =>
  rows.map(({ id: _old, ...fields }, index) =>
    realLedger.sealRow(labelOf(rows[index] as realTrain.LedgerEntry), fields, realSeal.sha256Hex),
  );
const sealed = sealAll(legacy);

test('every historical row seals with its fields unchanged', () => {
  const carried = sealed.map(({ id: _id, selfSha256: _seal, ...fields }) => fields);
  const original = legacy.map(({ id: _old, ...fields }) => fields);
  expect(carried).toEqual(original);
  expect(sealed.every((row) => realLedger.rowSealed(row, realSeal.sha256Hex))).toBe(true);
});

test('ids are content-derived: unique, stable across a reorder, and read back sealed', () => {
  expect(new Set(sealed.map(({ id }) => id)).size).toBe(sealed.length);
  expect(new Set(sealAll([...legacy].reverse()).map(({ id }) => id))).toEqual(
    new Set(sealed.map(({ id }) => id)),
  );
  const text = sealed.map((row) => `${JSON.stringify(row)}\n`).join('');
  expect(
    realLedger.parseLedgerText(text, 'l.jsonl', realSeal.sha256Hex).map(({ id }) => id),
  ).toEqual(sealed.map(({ id }) => id));
});

test('the core decide reproduces the recorded outcome of every status in the real generation', () => {
  const baseline = realTrain.baselineEntryFor(legacy) as realTrain.LedgerEntry;
  const generation = legacy.slice(legacy.lastIndexOf(baseline));
  const winner = realTrain.selectWinningAttempt(generation, baseline);
  const outcomes = generation.flatMap((row) => {
    const options = { hardFailure: row.hardFailure, requireGain: row.status === 'attempt' };
    if (row.status === 'rollback') {
      return [realTrain.decideRollbackGate(baseline, row).decision];
    }
    return row.status === 'attempt' || row.status === 'applied'
      ? [realTrain.decideNeverWorseGate(baseline, row, options).decision]
      : [];
  });
  expect(outcomes).toEqual(['accepted', 'accepted', 'accepted']);
  const applied = generation.find(({ status }) => status === 'applied');
  expect(applied?.sourceFingerprint).toBe(winner?.sourceFingerprint);
});
