import { describe, expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import * as realSdkClient from '@modelcontextprotocol/sdk/client/index.js';
import * as realBunModule from 'bun';
import * as fc from 'fast-check';
import * as realContracts from '../../../utils/contracts.js';
import * as realSearchFallback from '../../../utils/knowledge-base/search-fallback.js';
import * as realProcessModule from '../../../utils/process.js';

mock.module('node:os', () => realOs);
mock.module('./contracts.js', () => realContracts);
mock.module('./process.js', () => realProcessModule);
mock.module('./search-fallback.js', () => realSearchFallback);
mock.module('@modelcontextprotocol/sdk/client/index.js', () => realSdkClient);
mock.module('bun', () => realBunModule);

const { parseBackendEnvelope, redactBackendStorePaths } = await import(
  '../../../utils/knowledge-base/transport.js'
);

const text = fc.oneof(fc.string(), fc.constant('x<backend-store>y<backend-store>'));

describe('transport properties', () => {
  test('redacting twice equals redacting once', async () => {
    await fc.assert(
      fc.property(text, (value) =>
        expect(redactBackendStorePaths(redactBackendStorePaths(value))).toBe(
          redactBackendStorePaths(value),
        ),
      ),
    );
  });

  test('redacting leaves no home-relative backend path behind', async () => {
    await fc.assert(
      fc.property(text, (value) =>
        expect(redactBackendStorePaths(value).includes(`${realOs.homedir()}<backend-store>`)).toBe(
          false,
        ),
      ),
    );
  });

  test('parsing any string returns a result with text', async () => {
    await fc.assert(
      fc.property(fc.string(), (raw) =>
        expect(typeof parseBackendEnvelope(raw).text).toBe('string'),
      ),
    );
  });

  test('a content envelope round-trips its text and error flag', async () => {
    await fc.assert(
      fc.property(fc.stringMatching(/^[a-z ]{1,20}$/u), fc.boolean(), (words, isError) => {
        const parsed = parseBackendEnvelope(
          JSON.stringify({ content: [{ text: words, type: 'text' }], isError }),
        );
        expect(parsed.text).toBe(words);
        expect(parsed.isError).toBe(isError);
      }),
    );
  });
});
