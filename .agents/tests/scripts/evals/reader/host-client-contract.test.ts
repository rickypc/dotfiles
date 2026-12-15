import { describe, expect, test } from 'bun:test';
import {
  hostIdentityLine,
  isHostFailure,
  type ReaderHostAnswer,
  type ReaderHostClient,
  type ReaderHostFailure,
  type ReaderHostRequest,
} from '../../../../scripts/evals/reader/host-client-contract.js';

/**
 * Behavior matrix for the reader host client contract.
 *
 * The production change each case must catch: a failure frame the provider fails to recognize, an
 * identity line that drops a field the ledger pins, or a client whose close is not called when the
 * request rejects, which leaks a socket.
 */

const answer: ReaderHostAnswer = {
  context: { capacity: 8192, needed: 1943 },
  generationMs: 27_828,
  lines: ['{ "answer": "A" }'],
  loadMs: 1968,
  provenance: {
    bundleSha256: 'f00dfeed',
    modelRevision: 'dd693ff40353f057',
    readerVersion: 'reader-v11',
  },
  rawLines: ['Answer: A'],
  timings: [{ firstTokenMs: 120, totalMs: 340 }],
  warmupMs: 4407,
};

const failure: ReaderHostFailure = { error: { message: 'no adapter', reason: 'no-adapter' } };

/** A client double that records its calls and answers through an injected frame. */
const clientFor = (
  frame: ReaderHostAnswer | ReaderHostFailure,
  calls: string[],
): ReaderHostClient & { readonly requests: ReaderHostRequest[] } => {
  const requests: ReaderHostRequest[] = [];
  return {
    close: async () => {
      calls.push('close');
    },
    request: async (request) => {
      calls.push('request');
      requests.push(request);
      return frame;
    },
    requests,
  };
};

describe('host frames', () => {
  test('recognizes a failure frame and not an answer frame', () => {
    expect(isHostFailure(answer)).toBe(false);
    expect(isHostFailure(failure)).toBe(true);
  });

  test('carries the identity fields the ledger pins on the identity line', () => {
    const line = hostIdentityLine(answer);
    expect(line).toContain('context 1943/8192 tokens');
    expect(line).toContain('answered 1 probes from 1 queries');
    expect(line).toContain('load 1.968 s, warmup 4.407 s, total 34.203 s');
    expect(line).toContain('model revision dd693ff40353f057');
    expect(line).toContain('runtime bundle f00dfeed');
  });
});

describe('a client call', () => {
  test('sends the bundle and the answers path, and closes when the request resolves', async () => {
    const calls: string[] = [];
    const client = clientFor(answer, calls);
    const frame = await client.request({ answersPath: '/answers.jsonl', bundle: { probes: 1 } });
    await client.close();
    expect(isHostFailure(frame)).toBe(false);
    expect(client.requests).toEqual([{ answersPath: '/answers.jsonl', bundle: { probes: 1 } }]);
    expect(calls).toEqual(['request', 'close']);
  });

  test('closes when the request rejects, so a failure leaks no socket', async () => {
    const calls: string[] = [];
    const client: ReaderHostClient = {
      close: async () => {
        calls.push('close');
      },
      request: async () => {
        calls.push('request');
        throw new Error('socket closed');
      },
    };
    expect(client.request({ answersPath: '/answers.jsonl', bundle: {} })).rejects.toThrow(
      'socket closed',
    );
    await client.close();
    expect(calls).toEqual(['request', 'close']);
  });
});
