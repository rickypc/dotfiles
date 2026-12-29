import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import type { CommandDeclaration } from '../../../utils/cli/declaration.js';
import { parseCommandLine } from '../../../utils/cli/parse.js';
import { UsageError } from '../../../utils/cli/usage-error.js';

const single: CommandDeclaration<null> = {
  options: {
    count: { description: 'a count', type: 'string' },
    verbose: { description: 'a switch', type: 'boolean' },
  },
  run: () => null,
  script: 'x.ts',
  summary: 'single',
};
const group: CommandDeclaration<null> = {
  commands: { go: { run: () => null, summary: 'go' }, stop: { run: () => null, summary: 'stop' } },
  defaultCommand: 'go',
  script: 'y.ts',
  summary: 'group',
};
const argv = fc.array(
  fc.oneof(
    fc.string(),
    fc.constantFrom('--count', '--verbose', '--format', 'text', 'go', '--', '-h'),
  ),
);

const outcome = (declaration: CommandDeclaration<null>, args: string[]): string => {
  try {
    return JSON.stringify(parseCommandLine(declaration, args), (_key, value) =>
      typeof value === 'function' ? 'fn' : value,
    );
  } catch (error) {
    return error instanceof UsageError ? `usage:${error.message}` : `other:${String(error)}`;
  }
};

describe('parseCommandLine properties', () => {
  test.each([
    { declaration: single, name: 'a single command' },
    { declaration: group, name: 'a command group' },
  ])(
    '$name only returns a result or a typed usage error and is deterministic',
    async ({ declaration }) => {
      await fc.assert(
        fc.property(argv, (args) => {
          const first = outcome(declaration, args);
          expect(first.startsWith('other:')).toBe(false);
          expect(outcome(declaration, args)).toBe(first);
        }),
      );
    },
  );

  test('declared options round-trip from generated argv', async () => {
    await fc.assert(
      fc.property(fc.stringMatching(/^[a-z0-9]{1,8}$/u), fc.boolean(), (count, verbose) => {
        const result = parseCommandLine(single, [
          '--count',
          count,
          ...(verbose ? ['--verbose'] : []),
        ]);
        expect(result.kind === 'run' && result.input.values).toEqual({
          count,
          ...(verbose ? { verbose: true } : {}),
        });
      }),
    );
  });
});
