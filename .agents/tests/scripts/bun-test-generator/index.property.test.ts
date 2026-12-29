import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  canonicalTestPathFor,
  convertJestToBun,
  externalModuleSpecifiersFor,
  projectRootFor,
  renderBunTestTemplate,
  testPathFor,
  validateBunTestSource,
  validateExternalDependencyMocks,
} from '../../../scripts/bun-test-generator/index.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const extension = fc.constantFrom('.ts', '.js', '.tsx', '.mjs');
const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};
describe('bun-test-generator properties', () => {
  test('testPathFor is deterministic, under tests, and ends with .test.ts', async () => {
    await fc.assert(
      fc.property(
        word,
        fc.array(word, { maxLength: 3, minLength: 1 }),
        extension,
        (root, parts, ext) => {
          const sut = `/${root}/${parts.join('/')}${ext}`;
          const path = testPathFor(`/${root}`, sut);
          expect(testPathFor(`/${root}`, sut)).toBe(path);
          expect(path.startsWith(`/${root}/tests/`) && path.endsWith('.test.ts')).toBe(true);
        },
      ),
    );
  });
  test('projectRootFor picks the deepest package root and canonicalTestPathFor follows it', async () => {
    await fc.assert(
      fc.property(word, word, (outer, inner) => {
        const sut = `/${outer}/${inner}/src/file.ts`;
        const manifests = [`/${outer}/package.json`, `/${outer}/${inner}/package.json`];
        expect(projectRootFor(sut, manifests)).toBe(`/${outer}/${inner}`);
        expect(canonicalTestPathFor(sut, manifests)).toBe(
          `/${outer}/${inner}/tests/src/file.test.ts`,
        );
      }),
    );
  });
  test.each([
    { name: 'validateBunTestSource', run: (text: string) => validateBunTestSource(text) },
    { name: 'convertJestToBun', run: (text: string) => convertJestToBun(text) },
    {
      // biome-ignore lint/security/noSecrets: -
      name: 'validateExternalDependencyMocks',
      run: (text: string) => validateExternalDependencyMocks(text, text),
    },
    {
      // biome-ignore lint/security/noSecrets: -
      name: 'externalModuleSpecifiersFor',
      run: (text: string) => externalModuleSpecifiersFor(text),
    },
  ])('$name throws only an Error on any source string', async ({ run }) => {
    await fc.assert(
      fc.property(fc.string(), (source) => {
        const error = thrownBy(() => run(source));
        expect(error === undefined || error instanceof Error).toBe(true);
      }),
    );
  });
  test('convertJestToBun output imports from bun:test and drops @jest/globals', async () => {
    await fc.assert(
      fc.property(word, (name) => {
        const converted = convertJestToBun(
          `import { test, expect, jest } from '@jest/globals';\ntest('${name}', () => expect(1).toBe(1));\n`,
        );
        expect(converted).toContain("from 'bun:test'");
        expect(converted).not.toContain('@jest/globals');
      }),
    );
  });
  test('a template without cases is refused and a valid one renders deterministically', async () => {
    await fc.assert(
      fc.property(word, fc.integer(), (label, value) => {
        const template = {
          actualExpression: 'sut.value(input)',
          cases: [{ expected: value, input: value, label }],
          externalMocks: [],
          importPath: '../x.js',
          matcher: 'toBe' as const,
        };
        expect(renderBunTestTemplate(template)).toBe(renderBunTestTemplate(template));
        expect(thrownBy(() => renderBunTestTemplate({ ...template, cases: [] }))).toBeInstanceOf(
          Error,
        );
      }),
    );
  });
});
