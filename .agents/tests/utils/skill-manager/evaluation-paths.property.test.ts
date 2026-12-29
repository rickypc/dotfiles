import { describe, expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import * as fc from 'fast-check';

mock.module('node:os', () => ({ ...realOs, homedir: mock(() => '/test-home') }));

const { agentsRootFor, isWithin, skillNameFor } = await import(
  '../../../utils/skill-manager/evaluation-paths.js'
);

const segment = fc.stringMatching(/^[a-z]{1,6}$/u).filter((name) => name !== '.agents');
const skillName = fc
  .array(fc.stringMatching(/^[a-z0-9]{1,5}$/u), { maxLength: 3, minLength: 1 })
  .map((parts) => parts.join('-'));

describe('evaluation-paths properties', () => {
  test.each([
    {
      check: (head: string[], tail: string[]) => {
        const path = `/${head.join('/')}/.agents/${tail.join('/')}`;
        const root = agentsRootFor(path);
        expect(root?.endsWith('/.agents') && path.startsWith(root)).toBe(true);
      },
      name: 'the root ends with .agents and prefixes the path',
    },
    {
      check: (head: string[], tail: string[]) =>
        expect(agentsRootFor(`/${[...head, ...tail].join('/')}`)).toBeUndefined(),
      name: 'a path without .agents has no root',
    },
  ])('agentsRootFor: $name', async ({ check }) => {
    await fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 3, minLength: 1 }),
        fc.array(segment, { maxLength: 3, minLength: 1 }),
        (head, tail) => check(head, tail),
      ),
    );
  });

  test.each([
    { build: (root: string) => [root, root], expected: true, name: 'is reflexive' },
    {
      build: (root: string) => [`${root}/child`, root],
      expected: true,
      name: 'holds for a child path',
    },
    {
      build: (root: string) => [`${root}x/child`, root],
      expected: false,
      name: 'rejects a lookalike sibling',
    },
  ])('isWithin $name', async ({ build, expected }) => {
    await fc.assert(
      fc.property(fc.array(segment, { maxLength: 3, minLength: 1 }), (parts) => {
        const [path, root] = build(`/${parts.join('/')}`) as [string, string];
        expect(isWithin(path, root)).toBe(expected);
      }),
    );
  });

  test('skillNameFor returns a valid directory name and rejects others', async () => {
    await fc.assert(
      fc.property(skillName, (name) => expect(skillNameFor(`/some/dir/${name}`)).toBe(name)),
    );
    await fc.assert(
      fc.property(fc.stringMatching(/^[A-Z_ ]{1,6}$/u), (name) =>
        expect(() => skillNameFor(`/some/dir/${name}`)).toThrow('lowercase letters'),
      ),
    );
  });
});
