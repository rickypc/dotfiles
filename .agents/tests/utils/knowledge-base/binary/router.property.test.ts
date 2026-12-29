import { describe, expect, mock, test } from 'bun:test';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import * as fc from 'fast-check';
import {
  binaryTargetShape,
  flutterSnapshotHash,
  isBinaryContent,
} from '../../../../utils/knowledge-base/binary/router.js';

mock.module('node:buffer', () => ({ Buffer }));
mock.module('node:crypto', () => ({ createHash }));
mock.module('node:os', () => ({ tmpdir }));

const ascii = fc.stringMatching(/^[ -~\n]{0,60}$/u);
const segment = fc.stringMatching(/^[a-z]{1,6}$/u);

describe('binary router properties', () => {
  test.each([
    {
      build: (value: string) => `${value}\u0000${value}`,
      expected: true,
      name: 'a NUL byte makes content binary',
    },
    { build: (value: string) => value, expected: false, name: 'plain ASCII is not binary' },
  ])('isBinaryContent: $name', async ({ build, expected }) => {
    await fc.assert(
      fc.property(ascii, (value) => expect(isBinaryContent(build(value))).toBe(expected)),
    );
  });

  test('binaryTargetShape is total and deterministic', async () => {
    await fc.assert(
      fc.property(fc.string(), (target) => {
        expect(['file', 'process', 'process-pid', 'url']).toContain(
          binaryTargetShape(target).shape,
        );
        expect(binaryTargetShape(target)).toEqual(binaryTargetShape(target));
      }),
    );
  });

  test.each([
    { build: (value: string) => `/${value}`, name: 'an absolute path is a file', shape: 'file' },
    {
      build: (value: string) => `https://${value}`,
      name: 'an https address is a url',
      shape: 'url',
    },
    { build: () => '42', name: 'digits are a pid', shape: 'process-pid' },
  ])('binaryTargetShape: $name', async ({ build, shape }) => {
    await fc.assert(
      fc.property(segment, (value) => expect(binaryTargetShape(build(value)).shape).toBe(shape)),
    );
  });

  test('flutterSnapshotHash is total and returns 32 characters or nothing', async () => {
    await fc.assert(
      fc.property(fc.string(), (head) =>
        expect([undefined, 32]).toContain(flutterSnapshotHash(head)?.length),
      ),
    );
  });

  test('a head with the magic and a hash yields the hash', async () => {
    const magic = String.fromCharCode(0xf5, 0xf5, 0xdc, 0xdc);
    await fc.assert(
      fc.property(ascii, fc.stringMatching(/^[0-9a-f]{32}$/u), (prefix, hash) => {
        expect(flutterSnapshotHash(`${prefix}${magic}${'-'.repeat(16)}${hash}`)).toBe(hash);
      }),
    );
  });
});
