import path from 'node:path';
import { decide, NO_MEASUREMENT } from '../../../utils/quality-engine/decide.js';
import {
  baselineOf,
  carriedReceipt,
  carryProblems,
  type Fingerprint,
  type Receipt,
  receiptSealed,
  receiptText,
} from '../../../utils/quality-engine/target.js';
import type { GateTarget } from './paths.js';
import { guardOnlyProblems, type HeadDeps, type TokenDeps } from './tokens.js';

export interface GuardOnlyDeps extends HeadDeps, Pick<TokenDeps, 'tokenCounter'> {
  readonly sha256: (text: string) => string;
  readonly write: (message: string) => void;
  readonly writeText: (file: string, content: string) => Promise<void>;
}

/** A carried receipt must be the owner's own: its seal verifies and it names this document. */
const provenanceProblems = (
  previous: Receipt | undefined,
  document: string,
  sha256: (text: string) => string,
): readonly string[] => {
  if (previous === undefined) {
    return [];
  }
  return [
    ...(receiptSealed(previous, sha256)
      ? []
      : ['The prior receipt was edited by hand: its seal does not match.']),
    ...(previous.document === document
      ? []
      : [`The prior receipt is for ${previous.document}, not ${document}.`]),
  ];
};

/**
 * A text-only rewrite reuses its prior measurement when the probe set and the reader are unchanged
 * and no atom was lost, so it needs no reader run. A document with no prior receipt, a changed
 * probe set, or a lost atom is refused and must be recorded with the reader. The carry is a policy
 * of the one decision, so refusing and accepting share every other path with a measured record.
 */
export const recordGuardOnly = async (
  target: GateTarget,
  deps: GuardOnlyDeps,
  answerer: Fingerprint,
  parse: (content: string) => Receipt | undefined,
): Promise<boolean> => {
  const read = (file: string) => deps.readText(path.join(deps.agentsRoot, file));
  const [documentText, setText, previousText] = await Promise.all([
    read(target.document),
    read(target.setPath),
    read(target.receiptPath),
  ]);
  if (documentText === undefined || setText === undefined) {
    deps.write(
      `REJECTED ${target.document} (guard-only)\n  - The document or its comprehension set is missing.\n`,
    );
    return false;
  }
  const previous = previousText === undefined ? undefined : parse(previousText);
  const prior = [
    ...carryProblems(previous, deps.sha256(setText), answerer),
    ...provenanceProblems(previous, target.document, deps.sha256),
  ];
  const problems =
    previous === undefined
      ? prior
      : [...prior, ...(await guardOnlyProblems(target.document, deps))];
  const verdict = decide(previous?.measurement ?? NO_MEASUREMENT, baselineOf(previous), {
    carry: problems,
    fingerprintChanged: false,
  });
  if (previous === undefined || !verdict.accepted) {
    deps.write(
      `REJECTED ${target.document} (guard-only)\n${verdict.problems.map((problem) => `  - ${problem}`).join('\n')}\n`,
    );
    return false;
  }
  await deps.writeText(
    path.join(deps.agentsRoot, target.receiptPath),
    receiptText(carriedReceipt(previous, deps.sha256(documentText), deps.sha256)),
  );
  deps.write(`ACCEPTED ${target.document} (guard-only) carrying the prior measurement\n`);
  return true;
};
