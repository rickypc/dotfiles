import { describe, expect, mock, test } from 'bun:test';
import { groupBody } from '../../../scripts/loom/group.js';
import type { CommandBody, ParsedInput } from '../../../utils/cli/declaration.js';

const context = {
  listDirectory: async () => [],
  readStdin: async () => '',
  setExitCode: () => undefined,
  write: () => undefined,
  writeError: () => undefined,
};

const inputOf = (
  positionals: readonly string[],
  values: ParsedInput['values'] = {},
): ParsedInput => ({
  agentsRoot: undefined,
  command: 'grp',
  positionals,
  values,
});

const alpha = mock(async (input: ParsedInput) => ({ seen: input.positionals, via: input.command }));
const subs: Readonly<Record<string, CommandBody<unknown>>> = {
  alpha: {
    arity: [1, 2],
    options: { write: { description: 'w', type: 'boolean' } },
    positionals: '<a> [b]',
    renderText: (data) => `alpha:${JSON.stringify(data)}`,
    run: alpha,
    summary: 'alpha',
  },
  beta: { arity: [0, 0], positionals: '', run: async () => 'plain', summary: 'beta' },
  gamma: {
    options: {
      mode: { description: 'm', type: 'string' },
      write: { description: 'w', type: 'boolean' },
    },
    renderText: () => 'unused',
    run: async () => ({ ok: true }),
    summary: 'gamma',
  },
};
const group = groupBody('grp', 'A group.', subs);

describe('groupBody', () => {
  test('declares the sorted sub-verbs and the union of their options', () => {
    expect(group.positionals).toBe('<alpha|beta|gamma> [args]...');
    expect(Object.keys(group.options ?? {}).sort()).toEqual(['mode', 'write']);
    expect(group.arity).toEqual([1, Number.POSITIVE_INFINITY]);
  });

  test('dispatches to the named sub-verb with the rest of the positionals and its own command', async () => {
    const data = await group.run(inputOf(['alpha', 'x', 'y']), context);
    expect(data).toEqual({ seen: ['x', 'y'], via: 'grp alpha' });
    expect(group.renderText?.(data)).toBe('alpha:{"seen":["x","y"],"via":"grp alpha"}');
  });

  test('renders data of a sub-verb without a renderer, and unknown data, as JSON', async () => {
    const data = await group.run(inputOf(['gamma']), context);
    expect(group.renderText?.(data)).toBe('unused');
    expect(group.renderText?.({ other: 1 })).toBe('{\n  "other": 1\n}');
    expect(group.renderText?.('plain')).toBe('"plain"');
    expect(await group.run(inputOf(['beta']), context)).toBe('plain');
  });

  test.each([
    [['nope'], 'Unknown grp sub-verb "nope"; use one of alpha, beta, gamma.'],
    [[], 'Unknown grp sub-verb ""'],
    [['alpha'], 'grp alpha takes <a> [b].'],
    [['alpha', '1', '2', '3'], 'grp alpha takes <a> [b].'],
    [['beta', 'extra'], 'grp beta takes no arguments.'],
  ])('refuses the arguments %j', async (positionals, message) => {
    await expect(group.run(inputOf(positionals), context)).rejects.toThrow(message);
  });

  test('refuses a flag the chosen sub-verb does not declare but accepts its own', async () => {
    await expect(group.run(inputOf(['alpha', 'x'], { mode: 'fast' }), context)).rejects.toThrow(
      'grp alpha does not take --mode.',
    );
    expect(
      await group.run(inputOf(['alpha', 'x'], { mode: undefined, write: true }), context),
    ).toEqual({
      seen: ['x'],
      via: 'grp alpha',
    });
    expect(await group.run(inputOf(['alpha', 'x'], { mode: false }), context)).toEqual({
      seen: ['x'],
      via: 'grp alpha',
    });
  });

  test('rejects sub-verbs that declare one flag with different types', () => {
    expect(() =>
      groupBody('grp', 'x', {
        a: {
          options: { f: { description: 'f', type: 'boolean' } },
          run: async () => 1,
          summary: 'a',
        },
        b: {
          options: { f: { description: 'f', type: 'string' } },
          run: async () => 1,
          summary: 'b',
        },
      }),
    ).toThrow('Sub-verb b declares --f as string, not boolean.');
  });
});
