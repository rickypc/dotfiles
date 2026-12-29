import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { referenceVerificationLine } from '../../../scripts/review/reference-copy.js';

const verification = (identical: boolean, bytes: number, hash: string) => ({
  copyBytes: bytes,
  copyPath: 'c',
  copySha256: hash,
  identical,
  sizeMatches: identical,
  sourceBytes: bytes + 1,
  sourcePath: 's',
  sourceSha256: hash,
});
describe('referenceVerificationLine properties', () => {
  test('is deterministic and reflects pass or fail', async () => {
    await fc.assert(
      fc.property(
        fc.boolean(),
        fc.nat(),
        fc.stringMatching(/^[0-9a-f]{32}$/u),
        (identical, bytes, hash) => {
          const line = referenceVerificationLine(verification(identical, bytes, hash));
          expect(referenceVerificationLine(verification(identical, bytes, hash))).toBe(line);
          expect(line.startsWith(identical ? 'verified identical' : 'NOT identical')).toBe(true);
        },
      ),
    );
  });
});
