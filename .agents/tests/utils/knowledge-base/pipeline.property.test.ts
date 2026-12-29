import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realOs from 'node:os';
import { tmpdir } from 'node:os';
import * as fc from 'fast-check';
import * as realBinaryRouter from '../../../utils/knowledge-base/binary/router.js';
import * as realSearchFallback from '../../../utils/knowledge-base/search-fallback.js';
import * as realTransport from '../../../utils/knowledge-base/transport.js';
import * as realProcess from '../../../utils/process.js';

mock.module('node:crypto', () => realCrypto);
mock.module('node:os', () => realOs);
mock.module('./binary-router.js', () => realBinaryRouter);
mock.module('./process.js', () => realProcess);
mock.module('./knowledge-base-transport.js', () => realTransport);
mock.module('./search-fallback.js', () => realSearchFallback);
await import('../../helper/fs-mock.js');
const { stagedSpillPath } = await import('../../../utils/knowledge-base/pipeline.js');

describe('stagedSpillPath properties', () => {
  test.each([
    {
      check: (root: string, query: string) => {
        const first = stagedSpillPath(root, query);
        const second = stagedSpillPath(root, query);
        return first === second;
      },
      name: 'is deterministic',
    },
    {
      check: (root: string, query: string) =>
        stagedSpillPath(root, query).startsWith(`${tmpdir()}/knowledge-base-spill-`),
      name: 'sits directly under the temp directory',
    },
    {
      check: (root: string, query: string) =>
        /-[0-9a-f]{16}\.txt$/u.test(stagedSpillPath(root, query)),
      name: 'ends in a sixteen-character hash and .txt',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), (root, query) => expect(check(root, query)).toBe(true)),
    );
  });
});
