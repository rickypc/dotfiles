import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  conceptIndexPath,
  isKbConceptPath,
  linkTarget,
  mergedDirectoryIndex,
  renderDirectoryIndex,
  scopeIndexPath,
} from '../../../scripts/knowledge-base/concept.js';

const word = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/u);
const conceptPath = fc
  .tuple(word, word, word)
  .map(([scope, subject, name]) => `${scope}/${subject}/${name}.md`);
const entry = fc.record({ description: word, path: conceptPath, title: word });
describe('concept properties', () => {
  // biome-ignore lint/security/noSecrets: -
  test('isKbConceptPath never throws on any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => expect(typeof isKbConceptPath(text)).toBe('boolean')),
    );
  });
  test('index paths of a concept path stay in its scope and subject', async () => {
    await fc.assert(
      fc.property(conceptPath, (path) => {
        const [scope, subject] = path.split('/');
        expect(conceptIndexPath(path)).toBe(`${scope}/${subject}/index.md`);
        expect(scopeIndexPath(path)).toBe(`${scope}/index.md`);
      }),
    );
  });
  test('merging an entry that is already listed leaves the index unchanged', async () => {
    await fc.assert(
      fc.property(word, entry, (title, child) => {
        const merged = mergedDirectoryIndex(undefined, title, child);
        expect(mergedDirectoryIndex(merged, title, child)).toBe(merged);
      }),
    );
  });
  test('a rendered index lists each entry once, sorted', async () => {
    await fc.assert(
      fc.property(
        word,
        fc.uniqueArray(entry, { comparator: (a, b) => a.path === b.path }),
        (title, entries) => {
          const links = renderDirectoryIndex(title, entries)
            .split('\n')
            .filter((line) => line.startsWith('- '));
          const paths = entries
            .map((child) => child.path)
            .sort((left, right) => left.localeCompare(right));
          expect(links.length).toBe(entries.length);
          expect(links.map((link) => /\(([^)]+)\)/u.exec(link)?.[1])).toEqual(paths);
        },
      ),
    );
  });
  test('linkTarget always renders a markdown link tail', async () => {
    await fc.assert(
      fc.property(conceptPath, conceptPath, (from, to) =>
        expect(linkTarget(from, to)).toMatch(/^\]\(.+\)$/u),
      ),
    );
  });
});
