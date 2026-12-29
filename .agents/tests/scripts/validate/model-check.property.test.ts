import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  BENCH_COLUMNS,
  chunkDelta,
  consumeLines,
  errorMessageFrom,
  failureFor,
  payloadFor,
  promptFrom,
  renderBenchTable,
  splitList,
  uniqueList,
} from '../../../scripts/validate/model-check.js';

const item = fc.stringMatching(/^[a-z0-9-]{1,8}$/u);
const row = fc.record({
  'Model Name': item,
  'Response / Error Detail': item,
  'Status Code': fc.nat(),
  'Total Time (ms)': fc.nat(),
  'TTFT (ms)': fc.nat(),
});
describe('model-check properties', () => {
  test('uniqueList twice equals once', async () => {
    await fc.assert(
      fc.property(fc.string(), (value) =>
        expect(uniqueList(uniqueList(value).join(','))).toEqual(uniqueList(value)),
      ),
    );
  });
  test('splitList returns a joined list of clean items', async () => {
    await fc.assert(
      fc.property(fc.array(item), (items) => expect(splitList(items.join(','))).toEqual(items)),
    );
  });
  test.each([
    { name: 'chunkDelta', run: (text: string) => chunkDelta(text) },
    { name: 'errorMessageFrom', run: (text: string) => errorMessageFrom(text) },
    {
      name: 'consumeLines',
      run: (text: string) =>
        consumeLines(
          text.split('\n'),
          { contentParts: [], reasoningChars: 0, startTime: 0, ttftMs: 'N/A' },
          () => 1,
        ),
    },
  ])('$name never throws on any string', async ({ run }) => {
    await fc.assert(fc.property(fc.string(), (text) => expect(() => run(text)).not.toThrow()));
  });
  test('renderBenchTable has a header plus one line per result', async () => {
    await fc.assert(
      fc.property(fc.array(row), (rows) => {
        const lines = renderBenchTable(rows).split('\n');
        expect(lines.length).toBe(rows.length + 1);
        expect(lines[0]).toBe(BENCH_COLUMNS.join(' | '));
      }),
    );
  });
  test('failureFor is total over any value', async () => {
    await fc.assert(
      fc.property(fc.anything(), (value) =>
        expect(failureFor(value).status).toMatch(/^(TIMEOUT|CONN_ERR)$/u),
      ),
    );
  });
  test('payloadFor streams the given model with a non-empty prompt', async () => {
    await fc.assert(
      fc.property(item, fc.string(), (model, prompt) => {
        const payload = payloadFor(model, { PROMPT: prompt, THINKING_MODELS: model });
        expect(payload.model).toBe(model);
        expect(payload.reasoning_effort).toBe('low');
        expect(promptFrom({ PROMPT: prompt }).length).toBeGreaterThan(0);
      }),
    );
  });
});
