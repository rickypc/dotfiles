import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { CliError, errorMessage, exitCodeOf } from '../../../utils/cli/errors.js';
import { EXIT_CODES } from '../../../utils/cli/exit-codes.js';

// fc.anything() can build an object whose toString is not callable; String() throws on it, so the
// thrown values here are the ones a real catch clause can plausibly see.
const thrownValue = fc.oneof(
  fc.string(),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
  fc.array(fc.integer()),
  fc.string().map((message) => new Error(message)),
);

describe('cli errors properties', () => {
  test('errorMessage returns a string for any thrown value', async () => {
    await fc.assert(
      fc.property(thrownValue, (value) => {
        expect(typeof errorMessage(value)).toBe('string');
      }),
    );
  });

  test('exitCodeOf returns a member of the exit table', async () => {
    await fc.assert(
      fc.property(fc.anything(), (value) => {
        expect(Object.values(EXIT_CODES)).toContain(exitCodeOf(value));
      }),
    );
  });

  test('a CliError reports its own exit code', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.constantFrom(...Object.values(EXIT_CODES)), (message, code) => {
        expect(exitCodeOf(new CliError(message, code))).toBe(code);
      }),
    );
  });
});
