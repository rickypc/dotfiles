import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';

await import('../../helper/fs-mock.js');
const { readTargetShape } = await import('../../../utils/knowledge-base/read-target.js');

const segment = fc.stringMatching(/^[a-z]{1,6}$/u);

describe('readTargetShape properties', () => {
  test('is total and deterministic on any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (target) =>
        expect(['file', 'pid', 'process', 'symbol', 'url']).toContain(readTargetShape(target)),
      ),
    );
  });

  test.each([
    { build: (value: string) => `/${value}`, expected: 'file', name: 'an absolute path is a file' },
    {
      build: (value: string) => `/${value}/a.ts:3-9`,
      expected: 'file',
      name: 'an absolute path with a line range is a file',
    },
    {
      build: (value: string) => `https://${value}.com`,
      expected: 'url',
      name: 'an https address is a url',
    },
    { build: () => '12345', expected: 'pid', name: 'digits are a pid' },
    {
      build: (value: string) => `${value}.${value}`,
      expected: 'symbol',
      name: 'a dotted name is a symbol',
    },
    { build: (value: string) => value, expected: 'process', name: 'a bare word is a process' },
  ])('$name', async ({ build, expected }) => {
    await fc.assert(
      fc.property(segment, (value) => expect(readTargetShape(build(value))).toBe(expected)),
    );
  });
});
