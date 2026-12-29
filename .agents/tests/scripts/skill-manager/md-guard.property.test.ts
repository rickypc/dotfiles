import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  assertCompressiblePath,
  backupPathFor,
  digestFor,
  lockPathFor,
  validateCompression,
} from '../../../scripts/skill-manager/md-guard.js';

const digest = digestFor(() => {
  let seen = '';
  const hash = {
    digest: () => `h${seen.length}-${seen}`,
    update: (value: string) => {
      seen += value;
      return hash;
    },
  };
  return hash;
});
const segment = fc.stringMatching(/^[a-z]{1,8}$/u);
describe('md-guard properties', () => {
  test.each([
    {
      check: (root: string, name: string) =>
        expect(backupPathFor(root, `/${name}/doc.md`, digest)).toBe(
          backupPathFor(root, `/${name}/doc.md`, digest),
        ),
      name: 'backupPathFor is deterministic',
    },
    {
      check: (root: string, name: string) => {
        const backup = backupPathFor(root, `/${name}/doc.md`, digest);
        expect(lockPathFor(backup)).not.toBe(backup);
        expect(lockPathFor(backup).startsWith(backup)).toBe(true);
      },
      name: 'lockPathFor is distinct from and extends the backup path',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(fc.property(segment, segment, check));
  });
  test('digestFor gives equal digests for equal text', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => expect(digest.sha256(text)).toBe(digest.sha256(text))),
    );
  });
  test('validateCompression accepts an identity edit', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) =>
        expect(() => validateCompression(text, text)).not.toThrow(),
      ),
    );
  });
  test('assertCompressiblePath accepts plain markdown names', async () => {
    await fc.assert(
      fc.property(segment, (name) =>
        expect(() => assertCompressiblePath(`/${name}.md`)).not.toThrow(),
      ),
    );
  });
});
