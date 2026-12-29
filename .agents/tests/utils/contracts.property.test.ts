import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { failed, normalizePaths, passed } from '../../utils/contracts.js';

const somePaths = fc
  .array(fc.string(), { minLength: 1 })
  .filter((paths) => paths.some((path) => path.trim() !== ''));

describe('contracts properties', () => {
  test.each([
    {
      check: (paths: string[]) =>
        expect(normalizePaths(normalizePaths(paths))).toEqual(normalizePaths(paths)),
      name: 'normalizing twice equals normalizing once',
    },
    {
      check: (paths: string[]) => {
        const output = normalizePaths(paths);
        expect(new Set(output).size).toBe(output.length);
        expect(output.every((path) => path !== '' && path === path.trim())).toBe(true);
      },
      name: 'the output has no duplicates and no blank entries',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(fc.property(somePaths, (paths) => check(paths)));
  });

  test.each([
    { build: passed, status: 'passed' },
    { build: failed, status: 'failed' },
  ])('$status keeps the name and detail', async ({ build, status }) => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), (name, detail) => {
        expect(build(name, detail)).toEqual({ detail, name, status });
      }),
    );
  });
});
