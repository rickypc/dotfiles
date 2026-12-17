import { describe, expect, test } from 'bun:test';
import {
  highlightOf,
  MAX_CONCEPTS,
  narrowConcepts,
  renderNarrow,
} from '../../../scripts/knowledge-base/narrow.js';
import type { KnowledgeSearchResult } from '../../../scripts/knowledge-base/search.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const body = (line: string) => `---\ntype: note\n---\n# Heading\n\nfirst line\n${line}\n`;
const concept = (path: string, title = path): KnowledgeSearchResult => ({
  description: `about ${title}`,
  path,
  title,
  type: 'note',
});
const fileSystemFor = (files: Record<string, string>): FileSystem => ({
  exists: async () => true,
  mkdir: async () => undefined,
  readFile: async (path: string) => files[path] ?? '',
  rm: async () => {},
  writeFile: async () => {},
});
describe('highlightOf', () => {
  test('returns the body line with the most query words and skips frontmatter and headings', () => {
    expect(highlightOf(body('the retry logic lives here'), 'retry logic')).toBe(
      'the retry logic lives here',
    );
  });
  test('falls back to the first body line when no word matches and shortens long lines', () => {
    expect(highlightOf(body('other'), 'zzz')).toBe('first line');
    expect(highlightOf(body('x'.repeat(300)), 'x')).toHaveLength(160);
  });
  test('answers an empty highlight for a document without body lines', () => {
    expect(highlightOf('---\ntype: note\n---\n# Only heading\n', 'q')).toBe('');
  });
});
describe('narrowConcepts', () => {
  const matches = [
    concept('shared/a.md'),
    concept('other/b.md'),
    concept('project/c.md'),
    concept('project/d.md'),
    concept('shared/e.md'),
  ];
  const files = Object.fromEntries(
    matches.map((match) => [`/kb/${match.path}`, body(`line for ${match.path}`)]),
  );
  test('keeps project then shared matches, three at most, with highlights and the remainder', async () => {
    const { receipt, shown } = await narrowConcepts(fileSystemFor(files), {
      kbRoot: '/kb/',
      matches,
      query: 'line for',
      scopes: ['project', 'shared'],
    });
    expect(MAX_CONCEPTS).toBe(3);
    expect(shown.map((entry) => entry.path)).toEqual([
      'project/c.md',
      'project/d.md',
      'shared/a.md',
    ]);
    expect(receipt.concepts.map((entry) => entry.highlight)).toEqual([
      'line for project/c.md',
      'line for project/d.md',
      'line for shared/a.md',
    ]);
    expect(receipt).toMatchObject({ more: 1, query: 'line for', total: 4 });
    expect(receipt.scopes).toEqual(['project', 'shared']);
  });
  test('reports no concepts when nothing is in scope', async () => {
    const { receipt, shown } = await narrowConcepts(fileSystemFor(files), {
      kbRoot: '/kb',
      matches: [concept('other/b.md')],
      query: 'line',
      scopes: ['project', 'shared'],
    });
    expect(shown).toEqual([]);
    expect(receipt).toMatchObject({ concepts: [], more: 0, total: 0 });
  });
});
describe('renderNarrow', () => {
  test('prints a header, each concept with its highlight and the remainder hint', () => {
    const text = renderNarrow({
      concepts: [
        { description: 'd', highlight: 'h', path: 'shared/a.md', title: 'A', type: 'note' },
      ],
      more: 2,
      query: 'q',
      scopes: ['project', 'shared'],
      total: 3,
    });
    expect(text).toBe(
      [
        'kb search "q" (scopes: project, shared): 1 of 3',
        '1. A | shared/a.md | d',
        '   > h',
        '2 more match(es); narrow the query or read one with: knowledge-base read <kb-root> <path>',
      ].join('\n'),
    );
  });
  test('omits the remainder hint when everything is shown', () => {
    const text = renderNarrow({ concepts: [], more: 0, query: 'q', scopes: ['shared'], total: 0 });
    expect(text).toBe('kb search "q" (scopes: shared): 0 of 0');
  });
});
