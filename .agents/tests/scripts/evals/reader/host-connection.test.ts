import { describe, expect, mock, test } from 'bun:test';
import { encodeFrame } from '../../../../scripts/evals/reader/host.js';
import { connectHost } from '../../../../scripts/evals/reader/host-connection.js';

// The transport is the whole system under test: a fake socket stands in for the host, so no model
// load, host process, or Unix socket is ever opened.
const fakeSocket = () => {
  const listeners = new Map<string, ((payload?: unknown) => void)[]>();
  const written: Buffer[] = [];
  return {
    emit: (event: string, payload?: unknown) => {
      for (const listener of listeners.get(event) ?? []) {
        listener(payload);
      }
    },
    end: mock(() => undefined),
    frames: () => written.map((frame) => JSON.parse(frame.subarray(4).toString('utf8')) as unknown),
    on: (event: string, listener: (payload?: unknown) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
    write: (frame: Buffer) => {
      written.push(frame);
    },
  };
};

describe('connectHost', () => {
  test('answers one request with the frame the host sends back', async () => {
    const socket = fakeSocket();
    const client = await connectHost('/run/host.sock', () => socket);

    const pending = client.request({ bundle: 'b' });
    socket.emit('data', encodeFrame({ lines: ['answer'] }));

    expect(await pending).toEqual({ lines: ['answer'] });
    expect(socket.frames()).toEqual([{ bundle: 'b' }]);
  });

  test('decodes every frame that arrives in one chunk', async () => {
    const socket = fakeSocket();
    const client = await connectHost('/run/host.sock', () => socket);

    const pending = client.request({ bundle: 'b' });
    socket.emit(
      'data',
      Buffer.concat([encodeFrame({ lines: ['one'] }), encodeFrame({ ok: true })]),
    );

    expect(await pending).toEqual({ lines: ['one'] });
    const second = client.request({ bundle: 'c' });
    socket.emit('data', encodeFrame({ lines: ['two'] }));
    expect(await second).toEqual({ lines: ['two'] });
  });

  test('ignores a data payload that is not a buffer and still answers the next frame', async () => {
    const socket = fakeSocket();
    const client = await connectHost('/run/host.sock', () => socket);

    const pending = client.request({ bundle: 'b' });
    socket.emit('data', 'not a buffer');
    socket.emit('data', encodeFrame({ lines: ['answer'] }));

    expect(await pending).toEqual({ lines: ['answer'] });
  });

  test('rejects the in-flight request when the host closes the connection', async () => {
    const socket = fakeSocket();
    const client = await connectHost('/run/host.sock', () => socket);

    const pending = client.request({ bundle: 'b' });
    socket.emit('close');

    expect(pending).rejects.toThrow('the model host closed the connection');
  });

  test('rejects the in-flight request when the socket reports an error', async () => {
    const socket = fakeSocket();
    const client = await connectHost('/run/host.sock', () => socket);

    const pending = client.request({ bundle: 'b' });
    socket.emit('error', new Error('socket gone'));

    expect(pending).rejects.toThrow('socket gone');
  });

  test('rejects a second request while one is still in flight', async () => {
    const socket = fakeSocket();
    const client = await connectHost('/run/host.sock', () => socket);

    const pending = client.request({ bundle: 'b' });
    expect(client.request({ bundle: 'c' })).rejects.toThrow(
      'one host connection serves one request at a time',
    );

    socket.emit('data', encodeFrame({ lines: ['answer'] }));
    expect(await pending).toEqual({ lines: ['answer'] });
  });

  test('closes the socket the connector opened', async () => {
    const socket = fakeSocket();
    const paths: string[] = [];
    const client = await connectHost('/run/host.sock', (socketPath) => {
      paths.push(socketPath);
      return socket;
    });

    await client.close();

    expect(paths).toEqual(['/run/host.sock']);
    expect(socket.end).toHaveBeenCalledTimes(1);
  });
});
