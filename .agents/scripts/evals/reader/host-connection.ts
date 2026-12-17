import { connect } from 'node:net';
import { createFrameDecoder, encodeFrame } from './host-frame.js';
import type { ReaderHostClient } from './index.js';

export type HostConnector = (socketPath: string) => HostSocketLike;

/** The socket surface a reader client needs; `node:net` satisfies it and tests inject a fake. */
export interface HostSocketLike {
  readonly end: () => void;
  readonly on: (event: 'close' | 'data' | 'error', listener: (payload?: unknown) => void) => void;
  readonly write: (frame: Buffer) => void;
}

const CLOSED = 'the model host closed the connection';
const OVERLAPPING = 'one host connection serves one request at a time';

interface Pending {
  readonly reject: (error: unknown) => void;
  readonly resolve: (frame: unknown) => void;
}

/**
 * The client half of the model host transport: one framed request in, one framed answer out,
 * over the run's Unix-domain socket. The reader's host mode is transport-only, so this module
 * owns the socket and never loads a model itself.
 */
export const connectHost = async (
  socketPath: string,
  connectSocket: HostConnector = connect,
): Promise<ReaderHostClient> => {
  const socket = connectSocket(socketPath);
  const decode = createFrameDecoder();
  let pending: Pending | undefined;
  const settle = (action: (waiter: Pending) => void): void => {
    const waiter = pending;
    pending = undefined;
    if (waiter !== undefined) {
      action(waiter);
    }
  };
  socket.on('data', (payload: unknown) => {
    if (!Buffer.isBuffer(payload)) {
      return;
    }
    for (const frame of decode(payload)) {
      settle((waiter) => waiter.resolve(frame));
    }
  });
  socket.on('error', (error: unknown) => settle((waiter) => waiter.reject(error)));
  socket.on('close', () => settle((waiter) => waiter.reject(new Error(CLOSED))));
  return {
    close: async () => {
      socket.end();
    },
    request: (frame) =>
      new Promise<unknown>((resolve, reject) => {
        if (pending !== undefined) {
          reject(new Error(OVERLAPPING));
          return;
        }
        pending = { reject, resolve };
        socket.write(encodeFrame(frame));
      }),
  };
};
