import { describe, expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import * as path from 'node:path';
import * as fc from 'fast-check';
import realMatter from 'gray-matter';

mock.module('node:path', () => path);
mock.module('node:os', () => ({ ...realOs, homedir: mock(() => '/test-home') }));
mock.module('gray-matter', () => ({ default: realMatter }));

const { ignoredByAgentsGitignore, localMarkdownLinkTargets, parseMatrixJsonl, parseSkillRubric } =
  await import('../../../utils/skill-manager/index.js');

const name = fc.stringMatching(/^[a-z]{1,8}$/u);
const markdown = fc
  .array(
    fc.oneof(
      fc.string(),
      name.map((target) => `[text](${target}.md)`),
      name.map((target) => `[ref]: ${target}.md`),
    ),
  )
  .map((parts) => parts.join('\n'));

const outcomeKind = (run: () => unknown): string => {
  try {
    run();
    return 'returned';
  } catch (error) {
    return error instanceof Error ? 'error' : 'untyped';
  }
};

describe('skill-manager properties', () => {
  test('link targets are non-empty strings found in the source', async () => {
    await fc.assert(
      fc.property(markdown, (source) => {
        const targets = localMarkdownLinkTargets(source);
        expect(targets.every((target) => target !== '' && source.includes(target))).toBe(true);
      }),
    );
  });

  test('a generated link is always extracted', async () => {
    await fc.assert(
      fc.property(name, (target) =>
        expect(localMarkdownLinkTargets(`[a](${target}.md)`)).toEqual([`${target}.md`]),
      ),
    );
  });

  test.each([
    { name: 'parseSkillRubric', run: (text: string) => parseSkillRubric(text) },
    { name: 'parseMatrixJsonl', run: (text: string) => parseMatrixJsonl(text) },
  ])('$name only returns or throws an Error for any string', async ({ run }) => {
    await fc.assert(
      fc.property(fc.string(), (text) => expect(outcomeKind(() => run(text))).not.toBe('untyped')),
    );
  });

  test.each([
    { expected: false, name: 'an empty gitignore ignores nothing', rules: () => '' },
    { expected: true, name: 'a literal rule ignores the file', rules: (file: string) => file },
    {
      expected: false,
      name: 'a negated rule restores the file',
      rules: (file: string) => `${file}\n!${file}`,
    },
  ])('ignoredByAgentsGitignore: $name', async ({ rules, expected }) => {
    await fc.assert(
      fc.property(name, (file) =>
        expect(ignoredByAgentsGitignore('/root', `/root/${file}`, rules(file))).toBe(expected),
      ),
    );
  });
});
