import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  assertUnderRoot,
  renderChange,
  renderMove,
  sha256Text,
} from '../../../scripts/knowledge-base/files.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
describe('files properties', () => {
  test('sha256Text is deterministic with 64 hex characters', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        expect(sha256Text(text)).toMatch(/^[0-9a-f]{64}$/u);
        expect(sha256Text(text)).toBe(sha256Text(text));
      }),
    );
  });
  test('assertUnderRoot accepts children of the root', async () => {
    await fc.assert(
      fc.property(word, fc.array(word, { maxLength: 3, minLength: 1 }), (root, parts) =>
        expect(() => assertUnderRoot(`/${root}`, `/${root}/${parts.join('/')}`)).not.toThrow(),
      ),
    );
  });
  test.each([
    { name: 'a dot-dot escape', path: (root: string) => `/${root}/../outside` },
    { name: 'a sibling folder', path: (root: string) => `/${root}x/file` },
    { name: 'the root itself', path: (root: string) => `/${root}` },
  ])('assertUnderRoot rejects $name', async ({ path }) => {
    await fc.assert(
      fc.property(word, (root) => expect(() => assertUnderRoot(`/${root}`, path(root))).toThrow()),
    );
  });
  test('render functions are deterministic and carry their fields', async () => {
    await fc.assert(
      fc.property(word, word, word, fc.nat({ max: 50 }), (file, source, reason, lines) => {
        const change = {
          created: false,
          edits: 1,
          file,
          linesAfter: lines,
          linesBefore: 0,
          readBack: 'match',
          repairs: [],
          verb: 'edit' as const,
        };
        const move = { destination: 'd', reason, sha256: 'h', source };
        expect(renderChange(change as never)).toBe(renderChange(change as never));
        expect(renderChange(change as never)).toContain(file);
        expect(renderMove(move as never)).toContain(`reason: ${reason}`);
      }),
    );
  });
});
