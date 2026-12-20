import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { isBinaryBuffer, renderReport, runPool } from '../../scripts/sanitize-hidden.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
async function* generate(values: readonly string[]): AsyncGenerator<string> {
  for (const value of values) {
    yield value;
  }
}
describe('sanitize-hidden properties', () => {
  test('isBinaryBuffer is true when the bytes contain a NUL', () => {
    fc.assert(
      fc.property(fc.uint8Array(), fc.uint8Array(), (head, tail) =>
        expect(isBinaryBuffer(new Uint8Array([...head, 0, ...tail]))).toBe(true),
      ),
    );
  });
  test('isBinaryBuffer is false for plain ASCII text', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[ -~\n]{0,60}$/u), (value) =>
        expect(isBinaryBuffer(Buffer.from(value))).toBe(false),
      ),
    );
  });
  test('renderReport is deterministic and lists every file', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.array(fc.record({ bytes: fc.nat(), file: word })),
        (dryRun, files) => {
          const report = {
            changed: files.length,
            concurrency: 1,
            dryRun,
            files,
            root: '/r',
            totalBytes: 0,
          };
          expect(renderReport(report)).toBe(renderReport(report));
          expect(files.every(({ file }) => renderReport(report).includes(`  ${file}  (-`))).toBe(
            true,
          );
        },
      ),
    );
  });
  test('runPool runs every value once and keeps the order for any concurrency', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(word),
        fc.integer({ max: 5, min: 1 }),
        async (values, concurrency) => {
          expect(
            await runPool(generate(values), concurrency, async (value) => value.toUpperCase()),
          ).toEqual(values.map((value) => value.toUpperCase()));
        },
      ),
    );
  });
});
