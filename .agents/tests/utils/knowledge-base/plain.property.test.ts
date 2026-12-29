import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import type { KnowledgeBaseEnvelope } from '../../../utils/knowledge-base/envelope.js';
import { renderPlain } from '../../../utils/knowledge-base/plain.js';

const text = fc.string();
const result = fc.record({
  detail: fc.option(text, { nil: null }),
  kind: fc.constantFrom('binary' as const, 'file' as const, 'symbol' as const, 'text' as const),
  location: fc.option(fc.stringMatching(/^\/[a-z]{1,8}\/[a-z]{1,8}\.ts$/u), { nil: null }),
  name: fc.option(text, { nil: null }),
});
const envelope = fc.record({
  attempts: fc.constant([]),
  found: fc.boolean(),
  next: fc.array(text, { maxLength: 3 }),
  ok: fc.boolean(),
  query: fc.constant({ index: null, input: [], root: '/r' }),
  reliability: fc.record({
    backend: fc.constant(null),
    caveats: fc.array(text, { maxLength: 3 }),
    fallbackReason: fc.constant(null),
    indexedAt: fc.constant(null),
    note: text,
    refreshed: fc.boolean(),
  }),
  results: fc.array(result, { maxLength: 5 }),
  source: fc.constantFrom('code' as const, 'fallback' as const, 'none' as const),
  status: fc.constantFrom('empty' as const, 'error' as const, 'found' as const),
  transport: fc.constantFrom('cli' as const, 'mcp' as const, 'none' as const),
  verb: fc.constantFrom('inspect' as const, 'read' as const, 'search' as const),
}) as fc.Arbitrary<KnowledgeBaseEnvelope>;

describe('renderPlain properties', () => {
  test.each([
    {
      check: (value: KnowledgeBaseEnvelope) => expect(renderPlain(value)).toBe(renderPlain(value)),
      name: 'is deterministic',
    },
    {
      check: (value: KnowledgeBaseEnvelope) =>
        expect(renderPlain(value).startsWith(`status: ${value.status}`)).toBe(true),
      name: 'states the status first',
    },
    {
      check: (value: KnowledgeBaseEnvelope) =>
        expect(
          value.results.every(
            (entry) => entry.location === null || renderPlain(value).includes(entry.location),
          ),
        ).toBe(true),
      name: 'shows every result location',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(fc.property(envelope, (value) => check(value)));
  });
});
