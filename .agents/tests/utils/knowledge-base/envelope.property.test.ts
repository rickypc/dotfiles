import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';

await import('../../helper/fs-mock.js');
const {
  canonicalPath,
  capDetail,
  condenseKnowledgeBaseEnvelope,
  containsPath,
  redactEnvelope,
  searchLimit,
  transportKind,
} = await import('../../../utils/knowledge-base/envelope.js');
type Envelope = Parameters<typeof condenseKnowledgeBaseEnvelope>[0];

const segment = fc.stringMatching(/^[a-z]{1,6}$/u);
const absolute = fc
  .array(segment, { maxLength: 4, minLength: 1 })
  .map((parts) => `/${parts.join('/')}`);
const text = fc.oneof(fc.string(), fc.constant('<backend-store> and <backend-store>'));
const result = fc.record({
  detail: fc.option(text, { nil: null }),
  kind: fc.constantFrom('file' as const, 'text' as const),
  location: fc.option(text, { nil: null }),
  name: fc.option(text, { nil: null }),
});
const attempt = fc.record({
  command: text,
  detail: text,
  status: fc.constantFrom(
    'error' as const,
    'found' as const,
    'not-found' as const,
    'skipped' as const,
  ),
  strategy: segment,
});
const envelope = fc.record({
  attempts: fc.array(attempt, { maxLength: 3 }),
  found: fc.boolean(),
  next: fc.array(text, { maxLength: 2 }),
  ok: fc.boolean(),
  query: fc.constant({ index: null, input: [], root: '/r' }),
  reliability: fc.record({
    backend: fc.constant(null),
    caveats: fc.array(text, { maxLength: 2 }),
    fallbackReason: fc.constant(null),
    indexedAt: fc.constant(null),
    note: text,
    refreshed: fc.boolean(),
  }),
  results: fc.array(result, { maxLength: 14 }),
  source: fc.constant('code' as const),
  status: fc.constant('found' as const),
  transport: fc.constant('cli' as const),
  verb: fc.constantFrom('inspect' as const, 'read' as const, 'search' as const),
}) as fc.Arbitrary<Envelope>;

describe('knowledge-base envelope properties', () => {
  test('redacting an envelope twice equals redacting it once', async () => {
    await fc.assert(
      fc.property(envelope, (value) =>
        expect(redactEnvelope(redactEnvelope(value))).toEqual(redactEnvelope(value)),
      ),
    );
  });

  test('a search answer keeps at most the search limit of results', async () => {
    await fc.assert(
      fc.property(envelope, (value) => {
        const condensed = condenseKnowledgeBaseEnvelope(value);
        expect(
          value.verb === 'search'
            ? condensed.results.length <= searchLimit
            : condensed.results.length === value.results.length,
        ).toBe(true);
      }),
    );
  });

  test.each([
    {
      build: (size: number) => 'x'.repeat(size),
      check: (input: string, output: string) => output === input,
      name: 'short text is kept verbatim',
      range: [0, 20_000],
    },
    {
      build: (size: number) => 'x'.repeat(size),
      check: (input: string, output: string) =>
        output === `${input.slice(0, 20_000)}\n...truncated ${input.length - 20_000} chars`,
      name: 'long text keeps the cap and names the omission',
      range: [20_001, 30_000],
    },
  ])('capDetail: $name', async ({ build, check, range }) => {
    await fc.assert(
      fc.property(fc.integer({ max: range[1] ?? 0, min: range[0] ?? 0 }), (size) =>
        expect(check(build(size), capDetail(build(size)))).toBe(true),
      ),
      { numRuns: 20 },
    );
  });

  test.each([
    { check: (first: string) => containsPath(first, first), name: 'is reflexive' },
    {
      check: (first: string) => containsPath(first, `${first}/a`),
      name: 'holds from parent to child',
    },
    {
      check: (first: string) =>
        containsPath(first, `${first}/a`)
        && containsPath(`${first}/a`, `${first}/a/b`)
        && containsPath(first, `${first}/a/b`),
      name: 'is transitive',
    },
    {
      check: (first: string) => !containsPath(first, `${first}x/a`),
      name: 'rejects a lookalike sibling',
    },
  ])('containsPath $name', async ({ check }) => {
    await fc.assert(fc.property(absolute, (first) => expect(check(first)).toBe(true)));
  });

  test('canonicalPath is idempotent and drops trailing slashes', async () => {
    await fc.assert(
      fc.property(absolute, fc.integer({ max: 3, min: 0 }), (path, slashes) =>
        expect(canonicalPath(canonicalPath(`${path}${'/'.repeat(slashes)}`))).toBe(path),
      ),
    );
  });

  test('a missing transport is reported as none', () => {
    expect(transportKind(null)).toBe('none');
  });
});
