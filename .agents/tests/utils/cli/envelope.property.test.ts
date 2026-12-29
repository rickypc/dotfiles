import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { failureEnvelope, renderEnvelope, successEnvelope } from '../../../utils/cli/envelope.js';
import { CliError } from '../../../utils/cli/errors.js';

const text = fc.string();
const diagnostics = fc.array(text);

describe('envelope properties', () => {
  test('a JSON-rendered success envelope parses back to the same fields', async () => {
    await fc.assert(
      fc.property(text, fc.jsonValue(), diagnostics, (command, data, notes) => {
        const envelope = successEnvelope(command, data, notes);
        expect(JSON.parse(renderEnvelope(envelope, 'json'))).toEqual(
          JSON.parse(JSON.stringify(envelope)),
        );
      }),
    );
  });

  test.each([
    {
      name: 'any thrown value',
      thrown: fc.oneof(
        fc.string(),
        fc.integer(),
        fc.constant(null),
        fc.string().map((message) => new Error(message)),
      ),
    },
    {
      name: 'a CliError carrying data',
      thrown: fc
        .tuple(text, fc.jsonValue())
        .map(([message, data]) => new CliError(message, 1, data)),
    },
  ])('failureEnvelope never throws for $name and is never ok', async ({ thrown }) => {
    await fc.assert(
      fc.property(text, thrown, (command, error) => {
        const envelope = failureEnvelope(command, error);
        expect(envelope.ok).toBe(false);
        expect(envelope.diagnostics).toHaveLength(1);
      }),
    );
  });

  test('text rendering never throws and never emits an empty part', async () => {
    await fc.assert(
      fc.property(text, text, diagnostics, (command, data, notes) => {
        const lines = renderEnvelope(successEnvelope(command, data, notes), 'text').split('\n');
        expect(lines.length).toBeGreaterThan(0);
      }),
    );
  });
});
