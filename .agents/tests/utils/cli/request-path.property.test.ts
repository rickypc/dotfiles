import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { isTemporaryRequestPath } from '../../../utils/cli/request-path.js';

const name = fc.stringMatching(/^[a-z]{1,8}$/u);

describe('isTemporaryRequestPath properties', () => {
  test.each([
    {
      build: (dir: string, file: string) => [`/${dir}/${file}`, `/${dir}`],
      expected: true,
      name: 'a path under the temp dir is accepted',
    },
    {
      build: (dir: string, file: string) => [`/${dir}/${file}`, `/${dir}///`],
      expected: true,
      name: 'a trailing slash on the temp dir changes nothing',
    },
    {
      build: (dir: string, file: string) => [`/${dir}x/${file}`, `/${dir}`],
      expected: false,
      name: 'a lookalike sibling directory is rejected',
    },
    {
      build: (dir: string) => [`/${dir}`, `/${dir}`],
      expected: false,
      name: 'the temp dir itself is rejected',
    },
  ])('$name', async ({ build, expected }) => {
    await fc.assert(
      fc.property(name, name, (dir, file) => {
        const [requestPath, temporary] = build(dir, file) as [string, string];
        expect(isTemporaryRequestPath(requestPath, temporary)).toBe(expected);
      }),
    );
  });
});
