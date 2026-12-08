import path from 'node:path';
import { RATCHET_FILE } from './tokens.js';

// The objective reader runs the deterministic preflight itself and prints each rejection as
// `REJECTED by <check>: <reason>` on stderr; these helpers pass the inputs in and carry its own
// lines back unchanged, so the gate owns no second copy of any check.
export class PreflightRejected extends Error {}

export const orRejected = async <Measured>(
  measure: () => Promise<Measured>,
): Promise<Measured | { readonly rejected: string }> => {
  try {
    return await measure();
  } catch (error) {
    if (error instanceof PreflightRejected) {
      return { rejected: error.message };
    }
    throw error;
  }
};

export const preflightFlags = (
  target: { readonly document: string; readonly setPath: string; readonly skill?: string },
  agentsRoot: string,
): readonly string[] =>
  target.skill
    ? []
    : [
        '--preflight-document',
        target.document,
        '--preflight-set',
        path.join(agentsRoot, target.setPath),
        '--preflight-ratchet',
        path.join(agentsRoot, RATCHET_FILE),
      ];

export const rejectedLines = (stderr: string): string =>
  stderr
    .split('\n')
    .flatMap((line) =>
      line.includes('REJECTED by ') ? [line.slice(line.indexOf('REJECTED by '))] : [],
    )
    .join('\n');

export const assertNotRejected = (code: number, stderr: string): void => {
  const lines = rejectedLines(stderr);
  if (code !== 0 && lines !== '') {
    throw new PreflightRejected(lines);
  }
};
