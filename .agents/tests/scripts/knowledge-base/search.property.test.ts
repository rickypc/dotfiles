import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import {
  listKbScopeIndexes,
  maxKnowledgeBaseBatchSize,
} from '../../../scripts/knowledge-base/search.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const name = fc.stringMatching(/^[a-z]{1,8}$/u);
const fileSystemOf = (entries: readonly { name: string; directory: boolean }[]): FileSystem =>
  ({
    exists: async () => true,
    readdir: async () =>
      entries.map((entry) => ({ isDirectory: () => entry.directory, name: entry.name })),
  }) as unknown as FileSystem;
describe('listKbScopeIndexes properties', () => {
  test('lists directories only, sorted, without shared', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ directory: fc.boolean(), name }), { maxLength: 8 }),
        async (entries) => {
          const listed = await listKbScopeIndexes(fileSystemOf(entries), '/kb');
          const expected = entries
            .filter((entry) => entry.directory && entry.name !== 'shared')
            .map((entry) => entry.name)
            .sort((left, right) => left.localeCompare(right));
          expect(listed).toEqual(expected);
        },
      ),
    );
  });
  test('the batch size is a positive whole number', () => {
    expect(Number.isInteger(maxKnowledgeBaseBatchSize) && maxKnowledgeBaseBatchSize > 0).toBe(true);
  });
});
