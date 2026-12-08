import path from 'node:path';
import type { GateTarget } from './paths.js';
import { guardOnlyProblems, type HeadDeps } from './tokens.js';

/** The slice of a receipt the guard-only path reads and carries. */
interface Carried {
  readonly decision: string;
  readonly documentSha256: string;
  readonly fingerprint: unknown;
  readonly reason: string;
  readonly selfSha256: string;
  readonly setSha256: string;
}

export interface GuardOnlyDeps extends HeadDeps {
  readonly sha256: (text: string) => string;
  readonly write: (message: string) => void;
  readonly writeText: (file: string, content: string) => Promise<void>;
}

/** What the gate supplies so this module never imports the gate that calls it. */
export interface GuardOnlyOps<Receipt extends Carried> {
  readonly currentFingerprint: () => Receipt['fingerprint'];
  readonly fingerprintMatches: (
    left: Receipt['fingerprint'],
    right: Receipt['fingerprint'],
  ) => boolean;
  readonly formatReceipt: (receipt: Receipt) => string;
  readonly parse: (content: string) => Receipt | undefined;
  readonly sealReceipt: (
    receipt: Omit<Receipt, 'selfSha256'>,
    sha256: (text: string) => string,
  ) => Receipt;
}

const problemsOf = async <Receipt extends Carried>(
  target: GateTarget,
  previous: Receipt | undefined,
  setText: string,
  deps: GuardOnlyDeps,
  ops: GuardOnlyOps<Receipt>,
): Promise<readonly string[]> =>
  previous === undefined
    ? ['A guard-only receipt needs a prior receipt to carry; run record on a reader host first.']
    : [
        ...(previous.setSha256 === deps.sha256(setText)
          ? []
          : ['The comprehension set changed since the prior receipt; run record with the reader.']),
        ...(ops.fingerprintMatches(previous.fingerprint, ops.currentFingerprint())
          ? []
          : ['The reader changed since the prior receipt; run record with --rebaseline <reason>.']),
        ...(await guardOnlyProblems(target.document, deps)),
      ];

/**
 * A text-only rewrite reuses its prior measurement when the probe set and the reader are unchanged
 * and no atom was lost, so it needs no reader run. A document with no prior receipt, a changed
 * probe set, or a lost atom is refused and must be recorded with the reader.
 */
export const recordGuardOnly = async <Receipt extends Carried>(
  target: GateTarget,
  deps: GuardOnlyDeps,
  ops: GuardOnlyOps<Receipt>,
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
  const previous = previousText === undefined ? undefined : ops.parse(previousText);
  const problems = await problemsOf(target, previous, setText, deps, ops);
  if (previous === undefined || problems.length > 0) {
    deps.write(
      `REJECTED ${target.document} (guard-only)\n${problems.map((problem) => `  - ${problem}`).join('\n')}\n`,
    );
    return false;
  }
  const { selfSha256: _seal, ...rest } = previous;
  const receipt = ops.sealReceipt(
    { ...rest, decision: 'guard-only', documentSha256: deps.sha256(documentText), reason: '' },
    deps.sha256,
  );
  await deps.writeText(path.join(deps.agentsRoot, target.receiptPath), ops.formatReceipt(receipt));
  deps.write(`ACCEPTED ${target.document} (guard-only) carrying the prior measurement\n`);
  return true;
};
