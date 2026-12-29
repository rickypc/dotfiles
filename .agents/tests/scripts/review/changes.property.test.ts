import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { renderChanges } from '../../../scripts/review/changes.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const changeSet = fc.record({
  base: word,
  files: fc.uniqueArray(fc.record({ diff: word, path: word }), {
    comparator: (a, b) => a.path === b.path,
  }),
  root: word,
  tracked: word,
});
describe('renderChanges properties', () => {
  test('is deterministic and lists every file diff once', async () => {
    await fc.assert(
      fc.property(changeSet, (set) => {
        const rendered = renderChanges(set);
        expect(renderChanges(set)).toBe(rendered);
        expect(rendered.split('\n').length).toBe(2 + set.files.length);
      }),
    );
  });
});
