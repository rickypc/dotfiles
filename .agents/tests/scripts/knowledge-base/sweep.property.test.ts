import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { renderGate, renderSweep, runGate } from '../../../scripts/knowledge-base/sweep.js';

const line = fc.stringMatching(/^[a-z]{1,10}$/u);
describe('sweep properties', () => {
  test('renderGate is deterministic and shows every output line', async () => {
    await fc.assert(
      fc.property(fc.nat({ max: 3 }), fc.array(line), (exitCode, tail) => {
        const data = { command: 'run', exitCode, ok: exitCode === 0, tail };
        expect(renderGate(data)).toBe(renderGate(data));
        expect(tail.every((entry) => renderGate(data).includes(`  ${entry}`))).toBe(true);
        expect(
          renderGate(data).startsWith(exitCode === 0 ? 'status: done' : 'status: failed'),
        ).toBe(true);
      }),
    );
  });
  test('renderSweep is deterministic and mentions every line', async () => {
    await fc.assert(
      fc.property(fc.array(line), line, (lines, query) => {
        const data = { lines, page: 1, pages: 1, query, total: lines.length };
        expect(renderSweep(data)).toBe(renderSweep(data));
        expect(lines.every((entry) => renderSweep(data).includes(entry))).toBe(true);
      }),
    );
  });
  test('runGate reports ok exactly when the executor exits 0', async () => {
    await fc.assert(
      fc.property(fc.nat({ max: 3 }), async (code) => {
        const data = await runGate('/root', {
          executor: async () => ({ code, stderr: '', stdout: 'out' }),
          readOptional: async () => undefined,
        });
        expect(data.ok).toBe(code === 0);
        expect(data.exitCode).toBe(code);
      }),
    );
  });
});
