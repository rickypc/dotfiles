import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';

await import('../../helper/fs-mock.js');
const {
  knowledgeBaseProjectForRoot,
  parseIndexStatus,
  parseListProjects,
  parseSearchCode,
  parseSearchGraph,
} = await import('../../../utils/knowledge-base/status-parser.js');

const anyText = fc.oneof(
  fc.string(),
  fc.array(fc.string()).map((lines) => lines.join('\n')),
);
const lineCount = (text: string): number => text.split('\n').length;
const segment = fc.stringMatching(/^[a-z]{1,6}$/u);
const absolute = fc
  .array(segment, { maxLength: 3, minLength: 1 })
  .map((parts) => `/${parts.join('/')}`);

describe('status-parser properties', () => {
  test.each([
    { name: 'parseIndexStatus', run: (text: string) => parseIndexStatus(text) },
    { name: 'parseListProjects', run: (text: string) => parseListProjects(text) },
    { name: 'parseSearchCode', run: (text: string) => parseSearchCode(text) },
    { name: 'parseSearchGraph', run: (text: string) => parseSearchGraph(text) },
  ])('$name never throws on any string', async ({ run }) => {
    await fc.assert(fc.property(anyText, (text) => expect(() => run(text)).not.toThrow()));
  });

  test.each([
    { name: 'projects', rows: (text: string) => parseListProjects(text).length },
    { name: 'code rows', rows: (text: string) => parseSearchCode(text).rows.length },
    { name: 'graph rows', rows: (text: string) => parseSearchGraph(text).rows.length },
  ])('$name never outnumber the input lines', async ({ rows }) => {
    await fc.assert(
      fc.property(anyText, (text) => expect(rows(text)).toBeLessThanOrEqual(lineCount(text))),
    );
  });

  test('a project that owns the root is resolved by name', async () => {
    await fc.assert(
      fc.property(absolute, segment, (root, name) => {
        expect(
          knowledgeBaseProjectForRoot(`${root}/child`, [{ branch: null, name, rootPath: root }]),
        ).toBe(name);
      }),
    );
  });

  test('a root no project owns is rejected', async () => {
    await fc.assert(
      fc.property(absolute, (root) =>
        expect(() => knowledgeBaseProjectForRoot(root, [])).toThrow('No knowledge-base project'),
      ),
    );
  });
});
