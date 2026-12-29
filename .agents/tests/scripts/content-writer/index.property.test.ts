import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  type ClaimSource,
  type ContentBrief,
  canSupportClaim,
  renderContentOutline,
  validateContentBrief,
  validateContentPackage,
  validateRefreshInventory,
} from '../../../scripts/content-writer/index.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const brief = fc.record({
  audience: word,
  citationStyle: word,
  constraints: word,
  format: word,
  objective: word,
  scope: word,
  tone: word,
  webOptimization: fc.boolean(),
});
const source = (url: string, name: string): ClaimSource => ({
  author: name,
  date: name,
  publisher: name,
  sourceClass: 'official',
  url,
});
const thrown = (run: () => unknown): boolean => {
  try {
    run();
    return false;
  } catch {
    return true;
  }
};
describe('content-writer properties', () => {
  test('a complete brief validates and its outline lists the objective once', async () => {
    await fc.assert(
      fc.property(brief, (value) => {
        expect(() => validateContentBrief(value)).not.toThrow();
        expect(renderContentOutline(value)).toBe(renderContentOutline(value));
        expect(renderContentOutline(value).split('\n')[0]).toBe(`# ${value.objective}`);
      }),
    );
  });
  test('a blank brief field is always refused', async () => {
    await fc.assert(
      fc.property(brief, fc.constantFrom('audience', 'scope', 'tone'), (value, field) =>
        expect(
          thrown(() => validateContentBrief({ ...value, [field]: '  ' } as ContentBrief)),
        ).toBe(true),
      ),
    );
  });
  test('canSupportClaim needs an https url and a non-discovery class', async () => {
    await fc.assert(
      fc.property(word, (name) => {
        expect(canSupportClaim(source(`https://${name}.test`, name))).toBe(true);
        expect(canSupportClaim(source(`http://${name}.test`, name))).toBe(false);
        expect(
          canSupportClaim({ ...source(`https://${name}.test`, name), sourceClass: 'discovery' }),
        ).toBe(false);
      }),
    );
  });
  test('validateRefreshInventory passes only when every item is complete', async () => {
    await fc.assert(
      fc.property(
        fc.record({
          citations: fc.boolean(),
          currentness: fc.boolean(),
          purpose: fc.boolean(),
          quotations: fc.boolean(),
          structure: fc.boolean(),
        }),
        (inventory) =>
          expect(thrown(() => validateRefreshInventory(inventory))).toBe(
            !Object.values(inventory).every(Boolean),
          ),
      ),
    );
  });
  test('a package whose claim appears in the draft with a good source validates', async () => {
    await fc.assert(
      fc.property(brief, word, word, (value, name, statement) => {
        const url = `https://${name}.test`;
        const content = {
          brief: value,
          claims: [{ sourceUrl: url, statement }],
          draft: `text ${statement}`,
          result: 'ready' as const,
          sources: [source(url, name)],
        };
        expect(() => validateContentPackage(content)).not.toThrow();
        expect(thrown(() => validateContentPackage({ ...content, claims: [] }))).toBe(true);
      }),
    );
  });
});
