import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { createFrameDecoder, encodeFrame } from '../../../../scripts/evals/reader/host-frame.js';

const frames = fc.array(
  fc.jsonValue({ maxDepth: 3 }).map((value) => JSON.parse(JSON.stringify(value))),
  { maxLength: 5 },
);
describe('host-frame properties', () => {
  test('decode of encode returns the frames', async () => {
    await fc.assert(
      fc.property(frames, (list) => {
        const decode = createFrameDecoder();
        expect(decode(Buffer.concat(list.map(encodeFrame)))).toEqual(list);
      }),
    );
  });
  test('decoding is invariant under any chunk split of the stream', async () => {
    await fc.assert(
      fc.property(frames, fc.array(fc.nat({ max: 40 }), { maxLength: 6 }), (list, cuts) => {
        const bytes = Buffer.concat(list.map(encodeFrame));
        const decode = createFrameDecoder();
        const seen: unknown[] = [];
        let start = 0;
        for (const cut of cuts) {
          const end = Math.min(bytes.length, start + cut);
          seen.push(...decode(bytes.subarray(start, end)));
          start = end;
        }
        seen.push(...decode(bytes.subarray(start)));
        expect(seen).toEqual(list);
      }),
    );
  });
});
