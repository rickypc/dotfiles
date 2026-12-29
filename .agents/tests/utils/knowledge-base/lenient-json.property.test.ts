import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { parseLenientJson } from '../../../utils/knowledge-base/lenient-json.js';

const outcome = (input: string): 'error' | 'returned' | 'untyped' => {
  try {
    parseLenientJson(input);
    return 'returned';
  } catch (error) {
    return error instanceof Error ? 'error' : 'untyped';
  }
};

describe('parseLenientJson properties', () => {
  test.each([
    { name: 'compact JSON', render: (value: unknown) => JSON.stringify(value) },
    { name: 'indented JSON', render: (value: unknown) => JSON.stringify(value, null, 2) },
  ])('round-trips $name with no repairs', async ({ render }) => {
    await fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const parsed = parseLenientJson(render(value));
        expect(parsed.value).toEqual(JSON.parse(JSON.stringify(value)));
        expect(parsed.repairs).toEqual([]);
      }),
    );
  });

  test('a code fence around JSON is repaired and reported', async () => {
    await fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const parsed = parseLenientJson(`\`\`\`json\n${JSON.stringify(value)}\n\`\`\``);
        expect(parsed.value).toEqual(JSON.parse(JSON.stringify(value)));
        expect(parsed.repairs).toContain('code fence removed');
      }),
    );
  });

  test('any string either parses or throws an Error', async () => {
    await fc.assert(fc.property(fc.string(), (text) => expect(outcome(text)).not.toBe('untyped')));
  });
});
