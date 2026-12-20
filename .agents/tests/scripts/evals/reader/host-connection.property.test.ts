import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import {
  connectHost,
  type HostSocketLike,
} from '../../../../scripts/evals/reader/host-connection.js';
import { createFrameDecoder, encodeFrame } from '../../../../scripts/evals/reader/host-frame.js';

const echoSocket = (cut: number): HostSocketLike => {
  const listeners = new Map<string, (payload?: unknown) => void>();
  const decode = createFrameDecoder();
  return {
    end: () => undefined,
    on: (event, listener) => {
      listeners.set(event, listener);
    },
    write: (bytes) => {
      for (const frame of decode(bytes)) {
        const reply = encodeFrame(frame);
        const split = Math.min(cut, reply.length);
        listeners.get('data')?.(reply.subarray(0, split));
        listeners.get('data')?.(reply.subarray(split));
      }
    },
  };
};
describe('connectHost properties', () => {
  test('frames written to a fake socket come back decoded for any split', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.jsonValue({ maxDepth: 3 }).map((value) => JSON.parse(JSON.stringify(value))),
        fc.nat({ max: 30 }),
        async (frame, cut) => {
          const client = await connectHost('/x.sock', () => echoSocket(cut));
          expect(await client.request(frame as never)).toEqual(frame);
        },
      ),
    );
  });
});
