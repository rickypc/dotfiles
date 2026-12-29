import * as realSqlite from 'bun:sqlite';
import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realFsPromises from 'node:fs/promises';
import * as realPath from 'node:path';
import * as fc from 'fast-check';
import * as realMatrix from '../../../scripts/evals/engine/matrix.js';

const matrixPath = new URL('../../../scripts/evals/engine/matrix.ts', import.meta.url).pathname;

mock.module('node:crypto', () => realCrypto);
mock.module('node:fs/promises', () => realFsPromises);
mock.module('node:path', () => realPath);
mock.module('bun:sqlite', () => realSqlite);
mock.module(matrixPath, () => realMatrix);

const { accessLedgerPathFor, judgeKnowledgeAdmission, parseAccessEvent } = await import(
  '../../../utils/knowledge-base/observability.js'
);

const word = fc.stringMatching(/^[a-z]{3,12}$/u);
const hash = fc.stringMatching(/^[0-9a-f]{64}$/u);
const outcomeEvent = fc.record({
  eventType: fc.constant('session-outcome' as const),
  evidenceHash: hash,
  outcome: fc.constantFrom('success' as const, 'failure' as const, 'unknown' as const),
  sessionId: word,
  verifierId: word,
});
const feedbackEvent = fc.record({
  contentHash: hash,
  eventType: fc.constant('user-feedback' as const),
  feedback: fc.constantFrom('helpful' as const, 'harmful' as const),
  resourceId: word,
  resourceType: fc.constantFrom('knowledge' as const, 'skill' as const, 'other' as const),
  sessionId: word,
});
const admissionInput = fc.record({
  body: fc.string(),
  evidence: fc.string(),
  metadata: fc.record({ description: fc.string(), title: fc.string() }),
  renderedContent: fc.string(),
});

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('observability properties', () => {
  test.each([
    { event: outcomeEvent, name: 'a session outcome event' },
    { event: feedbackEvent, name: 'a user feedback event' },
  ])('parseAccessEvent round-trips $name through JSON', async ({ event }) => {
    await fc.assert(
      fc.property(event, (value) =>
        expect(parseAccessEvent(JSON.parse(JSON.stringify(value)))).toEqual(value),
      ),
    );
  });

  test('parseAccessEvent on any value returns an event or throws an Error', async () => {
    await fc.assert(
      fc.property(fc.anything(), (value) => {
        const thrown = thrownBy(() => parseAccessEvent(value));
        expect(thrown === undefined || thrown instanceof Error).toBe(true);
      }),
    );
  });

  test.each([
    { name: 'a passing validator', validator: () => undefined },
    {
      name: 'a rejecting validator',
      validator: () => {
        throw new Error('invalid');
      },
    },
  ])('judgeKnowledgeAdmission is deterministic and total with $name', async ({ validator }) => {
    await fc.assert(
      fc.property(admissionInput, (input) => {
        const receipt = judgeKnowledgeAdmission(input, validator);
        expect(judgeKnowledgeAdmission(input, validator)).toEqual(receipt);
        expect(receipt.verdict).toBe(receipt.admitted ? 'admitted' : 'rejected');
        expect(receipt.score.passed).toBeLessThanOrEqual(receipt.score.total);
      }),
    );
  });

  test('a rejecting validator never admits', async () => {
    await fc.assert(
      fc.property(admissionInput, (input) => {
        const reject = (): void => {
          throw new Error('invalid');
        };
        expect(judgeKnowledgeAdmission(input, reject).admitted).toBe(false);
      }),
    );
  });

  test('the ledger path sits under the root and is deterministic', async () => {
    await fc.assert(
      fc.property(fc.array(word, { maxLength: 3, minLength: 1 }), (parts) => {
        const root = `/${parts.join('/')}`;
        expect(accessLedgerPathFor(root)).toBe(`${root}/.knowledge-base/telemetry.sqlite`);
        expect(accessLedgerPathFor(`${root}/`)).toBe(accessLedgerPathFor(root));
      }),
    );
  });
});
