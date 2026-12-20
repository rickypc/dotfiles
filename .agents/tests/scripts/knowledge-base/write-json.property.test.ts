import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { type JsonPathApi, writeJson } from '../../../scripts/knowledge-base/write-json.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const pathApi: JsonPathApi = {
  isAbsolute: (value) => value.startsWith('/'),
  relative: (from, to) => (to.startsWith(`${from}/`) ? to.slice(from.length + 1) : '../outside'),
  resolve: (...paths) => paths.at(-1) ?? '',
};
const fileSystem = {} as FileSystem;
const harness = () => {
  const writes: string[] = [];
  return {
    dependencies: {
      fileSystem,
      pathApi,
      temporaryRoot: '/tmp-root',
      writeText: async (_fs: FileSystem, _path: string, content: string) => {
        writes.push(content);
      },
    },
    writes,
  };
};
const value = fc.jsonValue({ maxDepth: 3 }).map((entry) => JSON.parse(JSON.stringify(entry)));
describe('writeJson properties', () => {
  test('the written file parses back to the written value', async () => {
    await fc.assert(
      fc.asyncProperty(value, async (entry) => {
        const { dependencies, writes } = harness();
        await writeJson('/tmp-root/out.json', JSON.stringify(entry), dependencies);
        expect(JSON.parse(writes[0] ?? '')).toEqual(entry);
      }),
    );
  });
  test('an output path outside the temporary root writes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(value, async (entry) => {
        const { dependencies, writes } = harness();
        await writeJson('/elsewhere/out.json', JSON.stringify(entry), dependencies).catch(
          () => undefined,
        );
        expect(writes).toEqual([]);
      }),
    );
  });
});
