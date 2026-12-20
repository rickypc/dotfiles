import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { reconcileConcepts } from '../../../scripts/knowledge-base/reconcile.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const fileSystem = {
  exists: async () => false,
  mkdir: async () => undefined,
  readFile: async () => '',
  rm: async () => undefined,
  writeFile: async () => undefined,
} as FileSystem;
const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );
describe('reconcileConcepts properties', () => {
  test('a plan without operations is always refused', async () => {
    await fc.assert(
      fc.asyncProperty(word, word, word, async (scope, subject, name) => {
        const plan = { canonicalPath: `${scope}/${subject}/${name}.md`, links: [], operations: [] };
        const error = (await rejectionOf(reconcileConcepts(fileSystem, '/kb', plan))) as Error;
        expect(error.message).toContain('at least one operation');
      }),
    );
  });
  test('a relative knowledge-base root is always refused', async () => {
    await fc.assert(
      fc.asyncProperty(word, async (root) => {
        expect(
          (
            (await rejectionOf(
              reconcileConcepts(fileSystem, root, {
                canonicalPath: 'x',
                links: [],
                operations: [],
              }),
            )) as Error
          ).message,
        ).toContain('absolute');
      }),
    );
  });
});
