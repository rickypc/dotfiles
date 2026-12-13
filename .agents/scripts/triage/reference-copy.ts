/**
 * triage/reference-copy.ts - Verified-identical local copies of external references.
 *
 * When a human compares against an external artifact, the review surface serves a local copy
 * beside it. "Verified identical" must be a check, not an assertion: this module hash- and
 * size-compares a local copy against its source and reports identity, so a claim that survived a
 * 40-minute dispute can never rest on a guess again.
 */

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

/** One comparison, with the evidence the verdict was read from. */
export interface ReferenceVerification {
  readonly copyBytes: number;
  readonly copyPath: string;
  readonly copySha256: string;
  readonly identical: boolean;
  readonly sizeMatches: boolean;
  readonly sourceBytes: number;
  readonly sourcePath: string;
  readonly sourceSha256: string;
}

/** One-line human-readable verdict, safe to print beside the served copy. */
export const referenceVerificationLine = (verification: ReferenceVerification): string =>
  verification.identical
    ? `verified identical: ${verification.copyBytes} bytes, sha256 ${verification.copySha256.slice(0, 16)}`
    : `NOT identical: copy ${verification.copyBytes} bytes vs source ${verification.sourceBytes} bytes`;

/** SHA-256 of one file's bytes, the identity claim's evidence. */
const sha256Of = async (path: string): Promise<string> =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

/**
 * Compares a local copy against its source byte for byte. A missing or unreadable side fails the
 * verification instead of throwing: the caller reports a failed claim, never a crash.
 */
export const verifyReferenceCopy = async (
  copyPath: string,
  sourcePath: string,
): Promise<ReferenceVerification> => {
  const readSide = async (path: string): Promise<{ bytes: number; sha256: string } | null> => {
    try {
      return { bytes: (await stat(path)).size, sha256: await sha256Of(path) };
    } catch {
      return null;
    }
  };
  const copy = await readSide(copyPath);
  const source = await readSide(sourcePath);
  if (copy === null || source === null) {
    return {
      copyBytes: copy?.bytes ?? -1,
      copyPath,
      copySha256: copy?.sha256 ?? '',
      identical: false,
      sizeMatches: false,
      sourceBytes: source?.bytes ?? -1,
      sourcePath,
      sourceSha256: source?.sha256 ?? '',
    };
  }
  const sizeMatches = copy.bytes === source.bytes;
  return {
    copyBytes: copy.bytes,
    copyPath,
    copySha256: copy.sha256,
    identical: sizeMatches && copy.sha256 === source.sha256,
    sizeMatches,
    sourceBytes: source.bytes,
    sourcePath,
    sourceSha256: source.sha256,
  };
};
