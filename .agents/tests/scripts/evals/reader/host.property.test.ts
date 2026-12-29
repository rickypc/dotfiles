import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { hostUsage, parseHostArguments } from '../../../../scripts/evals/reader/host.js';

const positive = fc.integer({ max: 100_000, min: 1 });
const socket = fc.stringMatching(/^[a-z]{1,10}$/u).map((name) => `/run/${name}.sock`);
describe('host properties', () => {
  test('parseHostArguments never throws and returns undefined or options', async () => {
    await fc.assert(
      fc.property(fc.array(fc.string()), (args) => {
        const parsed = parseHostArguments(args);
        expect(parsed === undefined || parsed.instances >= 1).toBe(true);
      }),
    );
  });
  test('valid arguments parse to the same options in any pair order', async () => {
    await fc.assert(
      fc.property(
        socket,
        positive,
        positive,
        fc.boolean(),
        (socketPath, instances, capacity, flip) => {
          const pairs = [
            ['--socket', socketPath],
            ['--instances', String(instances)],
            ['--capacity', String(capacity)],
          ];
          const ordered = flip ? pairs.reverse() : pairs;
          expect(parseHostArguments(ordered.flat())).toEqual({ capacity, instances, socketPath });
        },
      ),
    );
  });
  test('hostUsage names every flag', () => {
    expect(
      ['--socket', '--instances', '--capacity'].every((flag) => hostUsage().includes(flag)),
    ).toBe(true);
  });
});
