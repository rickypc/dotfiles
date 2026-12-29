import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { agentsRootOf } from '../../utils/agents-root.js';

const segment = fc.stringMatching(/^[a-z]{1,6}$/u).filter((name) => name !== 'scripts');

describe('agentsRootOf properties', () => {
  test.each([
    {
      check: (head: string[], tail: string[]) =>
        agentsRootOf(`/${[...head, 'scripts', ...tail].join('/')}`) === `/${head.join('/')}`,
      name: 'the root is the path before the scripts folder',
    },
    {
      check: (head: string[], tail: string[]) => {
        const input = `/${[...head, 'scripts', ...tail].join('/')}`;
        return input.startsWith(agentsRootOf(input));
      },
      name: 'the root is a prefix of the input',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 4, minLength: 1 }),
        fc.array(segment, { maxLength: 3 }),
        (head, tail) => check(head, tail),
      ),
    );
  });

  test('a path without a scripts folder always throws', async () => {
    await fc.assert(
      fc.property(fc.array(segment, { maxLength: 4 }), (parts) => {
        expect(() => agentsRootOf(`/${parts.join('/')}`)).toThrow(
          'Not inside an agents scripts folder',
        );
      }),
    );
  });
});
