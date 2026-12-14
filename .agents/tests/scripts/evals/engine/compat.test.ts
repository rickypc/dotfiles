import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realDecide from '../../../../scripts/evals/engine/decide.js';
import * as realSeal from '../../../../scripts/evals/engine/seal.js';
import * as realTarget from '../../../../scripts/evals/engine/target.js';
import measuredReceipt from '../../../fixtures/loom-receipts/improved-or-perfect.json' with {
  type: 'json',
};
import instructionReceipt from '../../../fixtures/loom-receipts/instruction.json' with {
  type: 'json',
};

mock.module('node:crypto', () => realCrypto);
mock.module('../../../../scripts/evals/engine/decide.js', () => realDecide);
mock.module('../../../../scripts/evals/engine/seal.js', () => realSeal);
mock.module('../../../../scripts/evals/engine/target.js', () => realTarget);

// Real schema 2 receipts copied from evals/ prove the core still verifies what the gate stored:
// same seal bytes, same stored text, same decision on the stored measurement.
const fixtures = [instructionReceipt, measuredReceipt].map((fixture) => {
  const receipt = realTarget.parseReceipt(JSON.stringify(fixture));
  if (receipt === undefined) {
    throw new Error('fixture is not a readable schema 2 receipt');
  }
  return receipt;
});

test.each(fixtures.map((receipt) => [receipt.document, receipt] as const))(
  'the core verifies and reseals the stored receipt of %s',
  (_name, receipt) => {
    expect(realTarget.receiptSealed(receipt, realSeal.sha256Hex)).toBe(true);
    expect(realTarget.sealReceipt(receipt, realSeal.sha256Hex)).toEqual(receipt);
    expect(realTarget.receiptText(receipt).endsWith('}\n')).toBe(true);
  },
);

test.each([instructionReceipt, measuredReceipt])(
  'the stored fields of a fixture survive a text round trip',
  (fixture) => {
    const receipt = realTarget.parseReceipt(JSON.stringify(fixture));
    expect(JSON.parse(realTarget.receiptText(receipt as realTarget.Receipt))).toEqual(fixture);
  },
);

test.each(fixtures.map((receipt) => [receipt.document, receipt] as const))(
  'the core reproduces the recorded decision of %s',
  (_name, receipt) => {
    const verdict = realDecide.decide(receipt.measurement, receipt.baseline, {
      allowEqualReason: receipt.reason === '' ? undefined : receipt.reason,
      fingerprintChanged: false,
    });
    expect(verdict.accepted).toBe(true);
    expect(
      realTarget.recordedProblems(
        receipt,
        {
          aggregate: false,
          fingerprint: receipt.fingerprint,
          ids: [...receipt.measurement.trainPassed, ...receipt.measurement.trainFailed],
        },
        realSeal.sha256Hex,
      ),
    ).toEqual([]);
  },
);

test('a hand-edited receipt is rejected', () => {
  const edited = { ...fixtures[0], documentSha256: 'edited' } as realTarget.Receipt;
  expect(realTarget.receiptSealed(edited, realSeal.sha256Hex)).toBe(false);
});

test('the retired schema 1 layout is rejected with a clear message', () => {
  const legacy = JSON.stringify({ ...fixtures[0], schema: 1 });
  expect(realTarget.parseReceipt(legacy)).toBeUndefined();
  expect(realTarget.unreadableReceipt(legacy, 'r.json')).toContain('retired schema 1');
});
