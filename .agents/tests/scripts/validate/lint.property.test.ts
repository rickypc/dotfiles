import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { lintCommandsFor, lintDiagnostics, lintExitCode } from '../../../scripts/validate/lint.js';

const names = [
  'atom-maps',
  'biome',
  'declaration-order',
  'instruction-gate',
  'instruction-size',
  'pin-templates',
  'skills',
] as const;
const receipt = fc.record({
  name: fc.constantFrom(...names),
  result: fc.record({
    code: fc.integer({ max: 3, min: 0 }),
    stderr: fc.string(),
    stdout: fc.string(),
  }),
});
describe('lint properties', () => {
  test('lintExitCode is 0 exactly when every result passes', async () => {
    await fc.assert(
      fc.property(fc.array(receipt), (receipts) =>
        expect(lintExitCode(receipts) === 0).toBe(
          receipts.every(({ result }) => result.code === 0),
        ),
      ),
    );
  });
  test('lintDiagnostics never throws and is deterministic', async () => {
    await fc.assert(
      fc.property(fc.array(receipt), (receipts) =>
        expect(lintDiagnostics(receipts)).toBe(lintDiagnostics(receipts)),
      ),
    );
  });
  test.each([{ root: '/a' }, { root: '/b/c' }])(
    'lintCommandsFor lists unique names for $root',
    ({ root }) => {
      const listed = lintCommandsFor(root).map(({ name }) => name);
      expect(new Set(listed).size).toBe(listed.length);
      expect(lintCommandsFor(root)).toEqual(lintCommandsFor(root));
    },
  );
});
