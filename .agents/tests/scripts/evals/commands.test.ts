import { describe, expect, test } from 'bun:test';
import { commandBodyFor } from '../../../scripts/evals/commands.js';
import type { CommandBody } from '../../../utils/cli/declaration.js';

const body: CommandBody<{ readonly value: number }> = {
  arity: [1, 1],
  options: { own: { description: 'a local switch', type: 'boolean' } },
  positionals: '<input>',
  renderText: (data) => `value ${data.value}`,
  run: () => ({ value: 7 }),
  summary: 'Example.',
};

describe('commandBodyFor', () => {
  test('keeps every declared field of the body', () => {
    const adapted = commandBodyFor(body);
    expect(adapted.arity).toEqual([1, 1]);
    expect(adapted.options).toEqual({ own: { description: 'a local switch', type: 'boolean' } });
    expect(adapted.positionals).toBe('<input>');
    expect(adapted.summary).toBe('Example.');
  });

  test('narrows the renderer to the erased data type', () => {
    const adapted = commandBodyFor(body);
    expect(adapted.renderText?.({ value: 1 } as never)).toBe('value 1');
    expect(adapted.renderText?.({ value: 2 } as never)).toBe('value 2');
  });

  test('leaves a body without a renderer without one', () => {
    const adapted = commandBodyFor({ run: () => 1, summary: 'Bare.' });
    expect(adapted.renderText === undefined).toBe(true);
  });
});
