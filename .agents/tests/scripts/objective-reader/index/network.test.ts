import { describe, expect, mock, test } from 'bun:test';
import {
  createLocalFetch,
  createRetryingFetch,
  EXIT_CODES,
  isCertificateError,
  kvCapacityFor,
  type LocalFile,
  mapNetworkError,
} from '../../../../scripts/objective-reader/index.js';

describe('mapNetworkError', () => {
  test.each([
    [new Error('self signed certificate in certificate chain'), true],
    [Object.assign(new Error('boom'), { name: 'UNABLE_TO_GET_ISSUER_CERT' }), true],
    [new Error('connection reset'), false],
    ['plain failure', false],
  ])('maps %p', (error, certificate) => {
    const mapped = mapNetworkError(error, 'https://huggingface.co/secret/path?token=1');
    expect(mapped.exitCode).toBe(EXIT_CODES.failure);
    expect(mapped.message).toContain('huggingface.co');
    expect(mapped.message).not.toContain('secret');
    expect(mapped.message.includes('NODE_EXTRA_CA_CERTS')).toBe(certificate);
  });
});

describe('createLocalFetch', () => {
  const body = mock((start?: number, end?: number) => `body:${start}:${end}`);
  const open = mock(
    async (target: string): Promise<LocalFile | undefined> =>
      target === '/snap/dir/model.safetensors' ? { body, size: 100 } : undefined,
  );
  const localFetch = createLocalFetch('/snap', open);
  const url = 'https://huggingface.co/x/resolve/main/dir/model.safetensors';

  test('answers HEAD with the size and no body', async () => {
    const response = await localFetch(url, { method: 'HEAD' });
    expect(response.headers.get('content-length')).toBe('100');
    expect(await response.text()).toBe('');
  });

  test('serves the whole file without a range', async () => {
    const response = await localFetch(url);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('body:undefined:undefined');
  });

  test('serves a closed byte range as 206', async () => {
    const response = await localFetch(url, { headers: { range: 'bytes=10-19' } });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(response.headers.get('content-length')).toBe('10');
    expect(await response.text()).toBe('body:10:20');
  });

  test('serves an open-ended byte range to the last byte', async () => {
    const response = await localFetch(url, { headers: { range: 'bytes=90-' } });
    expect(response.headers.get('content-range')).toBe('bytes 90-99/100');
  });

  test('decodes the requested path before opening it', async () => {
    await localFetch('https://huggingface.co/x/resolve/main/dir%2Fmodel.safetensors');
    expect(open).toHaveBeenCalledWith('/snap/dir/model.safetensors');
  });

  test.each([
    'https://huggingface.co/x/unrelated',
    'https://huggingface.co/x/resolve/main/missing.bin',
  ])('answers 404 for %p', async (target) => {
    expect((await localFetch(target)).status).toBe(404);
  });
});

describe('kvCapacityFor', () => {
  const bundleOf = (document: string) => ({
    document,
    instructions: 'i',
    prompts: [{ query: 'q', query_id: 'a', run: 1 }],
  });

  test.each([
    [10, 8192],
    [100_000, 40_960],
    [10_000_000, 131_072],
  ])('a %p character document gets %p tokens of capacity', (length, expected) => {
    expect(kvCapacityFor(bundleOf('x'.repeat(length)))).toBe(expected);
  });

  test('a bundle without prompts still gets the minimum capacity', () => {
    expect(kvCapacityFor({ document: 'd', instructions: 'i', prompts: [] })).toBe(8192);
  });
});

describe('certificate retry', () => {
  const certificateError = new Error('self signed certificate in certificate chain');

  test('recognizes certificate failures only', () => {
    expect(isCertificateError(certificateError)).toBe(true);
    expect(isCertificateError(new Error('socket closed'))).toBe(false);
  });

  test('passes a successful response straight through', async () => {
    const base = mock(async () => new Response('ok'));
    const retrying = createRetryingFetch(base, () => ['ca']);

    expect(await (await retrying('https://x.test/')).text()).toBe('ok');
    expect(base).toHaveBeenCalledTimes(1);
  });

  test('retries once with the supplied trust store after a certificate failure', async () => {
    const base = mock(async (_input: URL | RequestInfo, init?: RequestInit) => {
      if (!Reflect.has(init ?? {}, 'tls')) {
        throw certificateError;
      }
      return new Response('retried');
    });
    const retrying = createRetryingFetch(base, () => ['system-ca']);

    expect(await (await retrying('https://x.test/', { method: 'GET' })).text()).toBe('retried');
    expect(base).toHaveBeenCalledTimes(2);
    expect(Reflect.get(base.mock.calls[1]?.[1] ?? {}, 'tls')).toEqual({ ca: ['system-ca'] });
  });

  test('rethrows other failures without a retry and a second certificate failure as is', async () => {
    const network = mock(async () => {
      throw new Error('socket closed');
    });
    await expect(createRetryingFetch(network, () => [])('https://x.test/')).rejects.toThrow(
      'socket closed',
    );
    expect(network).toHaveBeenCalledTimes(1);

    const persistent = mock(async () => {
      throw certificateError;
    });
    await expect(createRetryingFetch(persistent, () => [])('https://x.test/')).rejects.toBe(
      certificateError,
    );
    expect(persistent).toHaveBeenCalledTimes(2);
  });
});
