import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { withPlainDefault } from '../../../utils/cli/plain-default.js';

const args = fc.array(fc.string());

describe('withPlainDefault properties', () => {
  test('applying it twice equals applying it once', async () => {
    await fc.assert(
      fc.property(args, (list) =>
        expect(withPlainDefault(withPlainDefault(list))).toEqual(withPlainDefault(list)),
      ),
    );
  });

  test('the original arguments stay in order at the end', async () => {
    await fc.assert(
      fc.property(args, (list) => {
        const result = withPlainDefault(list);
        expect(result.slice(result.length - list.length)).toEqual(list);
      }),
    );
  });
});
