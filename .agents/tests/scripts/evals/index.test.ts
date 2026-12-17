import { expect, test } from 'bun:test';
import { commandBodyFor, createCommand } from '../../../scripts/evals/index.js';

test('the engine entrypoint declares the measure, check and verify verbs', () => {
  const declaration = createCommand();
  expect(declaration.script).toBe('scripts/evals/index.ts');
  expect(
    Object.keys(('commands' in declaration ? declaration.commands : undefined) ?? {}).sort(),
  ).toEqual(['check', 'measure', 'verify']);
});
test('commandBodyFor narrows the rendered data and leaves a body without a renderer alone', () => {
  const rendered = commandBodyFor({
    renderText: (data: number) => `n=${data}`,
    run: () => 1,
    summary: 's',
  });
  expect(rendered.renderText?.(2)).toBe('n=2');
  expect(commandBodyFor({ run: () => 1, summary: 's' }).renderText).toBeUndefined();
});
