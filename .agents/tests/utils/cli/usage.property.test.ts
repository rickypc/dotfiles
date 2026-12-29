import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import type { CommandDeclaration } from '../../../utils/cli/declaration.js';
import { usageText } from '../../../utils/cli/usage.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const option = fc.record({
  description: word,
  multiple: fc.boolean(),
  type: fc.constantFrom('boolean' as const, 'string' as const),
});
const body = fc.record({
  options: fc.dictionary(word, option, { maxKeys: 4 }),
  run: fc.constant(() => null),
  summary: word,
});
const declaration = fc.oneof(
  fc.tuple(word, body).map(([script, single]): CommandDeclaration<null> => ({ ...single, script })),
  fc
    .tuple(word, word, fc.dictionary(word, body, { maxKeys: 3, minKeys: 1 }))
    .map(
      ([script, summary, commands]): CommandDeclaration<null> => ({ commands, script, summary }),
    ),
);

describe('usageText properties', () => {
  test('the text names the script and every declared option', async () => {
    await fc.assert(
      fc.property(declaration, (entry) => {
        const usage = usageText(entry);
        const bodies = entry.commands === undefined ? [entry] : Object.values(entry.commands);
        const names = bodies.flatMap((item) => Object.keys(item.options ?? {}));
        expect(usage).toContain(entry.script);
        expect(names.every((name) => usage.includes(`--${name}`))).toBe(true);
      }),
    );
  });
});
