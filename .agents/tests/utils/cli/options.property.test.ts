import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  optionSet,
  STANDARD_SWITCHES,
  type StandardSwitchName,
} from '../../../utils/cli/options.js';

const names = Object.keys(STANDARD_SWITCHES) as StandardSwitchName[];

describe('optionSet properties', () => {
  test.each([
    {
      check: (picked: StandardSwitchName[], keys: string[]) =>
        picked.every((name) => keys.includes(name)),
      name: 'contains every requested switch',
    },
    {
      check: (picked: StandardSwitchName[], keys: string[]) =>
        new Set(keys).size === keys.length && keys.length <= picked.length,
      name: 'has no duplicate names',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(
      fc.property(fc.array(fc.constantFrom(...names)), (picked) => {
        expect(check(picked, Object.keys(optionSet(picked)))).toBe(true);
      }),
    );
  });
});
