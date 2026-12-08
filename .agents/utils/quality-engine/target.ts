/**
 * The target record every loom pipeline builds, and the one pipeline that answers it.
 *
 * A target names the subject (a document or the skill catalog), the probe set it is measured
 * against, the answerer that read it, and the policy that decides. `judge` asks the never-worse
 * question, `receiptFor` seals the accepted answer, and `recordedProblems` re-asks it of a stored
 * receipt, so the instruction gate and skill-description routing differ only in the target they
 * build and the evidence they carry.
 */

import {
  type Baseline,
  type DecidePolicy,
  type Decision,
  decide,
  type Measurement,
  sameIds,
  type Verdict,
} from './decide.js';
import { canonicalize, formatRecord, type Sha256, sealedFields, sealRecord } from './seal.js';

export interface Fingerprint {
  readonly bundleSha256: string;
  readonly maxNewTokens: number;
  readonly modelRevision: string;
  readonly readerVersion: string;
}

export interface Receipt extends ReceiptEvidence {
  readonly baseline: Baseline | null;
  readonly decision: Decision;
  readonly document: string;
  readonly documentSha256: string;
  readonly fingerprint: Fingerprint;
  readonly measurement: Measurement;
  readonly reason: string;
  // Stores the target record {subject, probeSet, answerer, policy}; schema 1 is retired.
  readonly schema: 2;
  readonly selfSha256: string;
  readonly setPath: string;
  readonly setSha256: string;
}

/** Evidence a target owns and the receipt carries beside the shared fields. */
export interface ReceiptEvidence {
  readonly catalogManifestSha256?: string;
  readonly counterfactual?: { readonly probes: number; readonly seed: number };
  readonly runId?: string;
  readonly runReferenceSha256?: string;
}

export interface RecordedExpectation {
  readonly aggregate: boolean;
  readonly fingerprint: Fingerprint;
  readonly ids: readonly string[];
}

export interface Target {
  readonly answerer: Fingerprint;
  readonly evidence?: ReceiptEvidence;
  // Evidence beyond the answerer that makes scores incomparable, such as a changed catalog.
  readonly evidenceChanged?: boolean;
  readonly policy: Omit<DecidePolicy, 'fingerprintChanged'>;
  readonly probeSet: { readonly path: string; readonly sha256: string };
  readonly subject: { readonly path: string; readonly sha256: string };
}

type Unsealed = Omit<Receipt, 'selfSha256'>;

const REASONED: readonly Decision[] = ['allowed-equal', 'rebaseline', 'swap'];

export const baselineOf = (previous: Receipt | undefined): Baseline | null =>
  previous === undefined
    ? null
    : {
        trainPassed: previous.measurement.trainPassed,
        validationPassed: previous.measurement.validationPassed,
      };

// A stored result that a fresh decision would reject is worse, whatever its seal says.
const comparisonProblems = (receipt: Receipt, aggregate: boolean): string[] => {
  if (!receipt.baseline || /^(baseline|guard-only|rebaseline|swap)$/u.test(receipt.decision)) {
    return [];
  }
  const verdict = decide(receipt.measurement, receipt.baseline, {
    aggregate,
    allowEqualReason: receipt.decision === 'allowed-equal' ? receipt.reason : undefined,
    fingerprintChanged: false,
  });
  return verdict.problems.map((problem) => `Recorded result is worse: ${problem}`);
};

export const fingerprintMatches = (left: Fingerprint, right: Fingerprint): boolean =>
  left.bundleSha256 === right.bundleSha256
  && left.maxNewTokens === right.maxNewTokens
  && left.modelRevision === right.modelRevision
  && left.readerVersion === right.readerVersion;

/** Why a prior receipt cannot be carried over a text-only rewrite; empty when it can. */
export const carryProblems = (
  previous: Receipt | undefined,
  probeSetSha256: string,
  answerer: Fingerprint,
): readonly string[] =>
  previous === undefined
    ? ['A guard-only receipt needs a prior receipt to carry; run record on a reader host first.']
    : [
        ...(previous.setSha256 === probeSetSha256
          ? []
          : ['The comprehension set changed since the prior receipt; run record with the reader.']),
        ...(fingerprintMatches(previous.fingerprint, answerer)
          ? []
          : ['The reader changed since the prior receipt; run record with --rebaseline <reason>.']),
      ];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The one question: is this measurement never-worse against the target's previous receipt? */
export const judge = (
  target: Target,
  measurement: Measurement,
  previous: Receipt | undefined,
): Verdict =>
  decide(measurement, baselineOf(previous), {
    ...target.policy,
    fingerprintChanged:
      previous !== undefined
      && (!fingerprintMatches(previous.fingerprint, target.answerer)
        || target.evidenceChanged === true),
  });

const mapOrUndefined = <Value>(value: unknown, read: (record: Record<string, unknown>) => Value) =>
  isRecord(value) ? read(value) : undefined;

const fromWireV2 = (value: Record<string, unknown>): Receipt | undefined => {
  const subject = mapOrUndefined(value.subject, (record) => record);
  const probeSet = mapOrUndefined(value.probeSet, (record) => record);
  const policy = mapOrUndefined(value.policy, (record) => record);
  const evidence = isRecord(value.evidence) ? value.evidence : {};
  if (
    subject === undefined
    || probeSet === undefined
    || policy === undefined
    || !isRecord(value.measurement)
    || !isRecord(value.answerer)
    || typeof policy.decision !== 'string'
    || typeof policy.reason !== 'string'
  ) {
    return undefined;
  }
  return {
    ...evidence,
    baseline: value.baseline,
    decision: policy.decision,
    document: subject.path,
    documentSha256: subject.sha256,
    fingerprint: value.answerer,
    measurement: value.measurement,
    reason: policy.reason,
    schema: 2,
    selfSha256: value.selfSha256,
    setPath: probeSet.path,
    setSha256: probeSet.sha256,
  } as unknown as Receipt;
};

/** Reads a stored schema 2 receipt; undefined for anything else, including retired schema 1. */
export const parseReceipt = (text: string): Receipt | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) {
      return undefined;
    }
    return value.schema === 2 ? fromWireV2(value) : undefined;
  } catch {
    return undefined;
  }
};

const reasonOf = (policy: Target['policy']): string =>
  policy.rebaselineReason ?? policy.allowEqualReason ?? policy.swapReason ?? '';

const reasonProblems = (receipt: Receipt): string[] =>
  REASONED.includes(receipt.decision) && receipt.reason.trim() === ''
    ? [`The ${receipt.decision} decision has no recorded reason.`]
    : [];

/** Why no receipt could be read: absent or unreadable, or written in the retired schema 1. */
export const unreadableReceipt = (text: string | undefined, file: string): string => {
  const retired = text !== undefined && /"schema":\s*1\b/u.test(text);
  return retired
    ? `The receipt at ${file} uses the retired schema 1 layout; run record where a GPU adapter exists to write schema 2.`
    : `No valid receipt at ${file}; run record where a GPU adapter exists.`;
};

/** The stored fields of a receipt, without its seal. */
export const wireFields = (receipt: Unsealed): object => {
  const { catalogManifestSha256, counterfactual, runId, runReferenceSha256 } = receipt;
  const evidence = Object.fromEntries(
    Object.entries({ catalogManifestSha256, counterfactual, runId, runReferenceSha256 }).filter(
      ([, value]) => value !== undefined,
    ),
  );
  return {
    answerer: receipt.fingerprint,
    baseline: receipt.baseline,
    ...(Object.keys(evidence).length > 0 ? { evidence } : {}),
    measurement: receipt.measurement,
    policy: { decision: receipt.decision, reason: receipt.reason },
    probeSet: { path: receipt.setPath, sha256: receipt.setSha256 },
    schema: 2,
    subject: { path: receipt.document, sha256: receipt.documentSha256 },
  };
};

export const receiptSealed = (receipt: Receipt, sha256: Sha256): boolean => {
  const { selfSha256, ...fields } = receipt;
  return selfSha256 === sha256(sealedFields(wireFields(fields)));
};

/** The exact text a receipt is stored as: its wire fields plus its seal. */
export const receiptText = (receipt: Receipt): string => {
  const { selfSha256, ...fields } = receipt;
  return formatRecord(canonicalize({ ...wireFields(fields), selfSha256 }) as object);
};

export const recordedProblems = (
  receipt: Receipt,
  expected: RecordedExpectation,
  sha256: Sha256,
): string[] => {
  const recordedIds = [...receipt.measurement.trainPassed, ...receipt.measurement.trainFailed];
  const checks: readonly [boolean, string][] = [
    [!receiptSealed(receipt, sha256), 'The receipt was edited by hand: its seal does not match.'],
    [
      !fingerprintMatches(receipt.fingerprint, expected.fingerprint),
      'The receipt was recorded by a different reader; rerun record with --rebaseline <reason>.',
    ],
    [
      !sameIds(recordedIds, expected.ids),
      'The receipt does not cover exactly the active train probes of the set.',
    ],
  ];
  return [
    ...checks.filter(([failing]) => failing).map(([, message]) => message),
    ...comparisonProblems(receipt, expected.aggregate),
    ...reasonProblems(receipt),
  ];
};

export const sealReceipt = (receipt: Unsealed, sha256: Sha256): Receipt =>
  canonicalize({
    ...receipt,
    selfSha256: sealRecord(wireFields(receipt), sha256).selfSha256,
  }) as Receipt;

/** Carries the prior measurement onto the rewritten subject; nothing is measured. */
export const carriedReceipt = (
  previous: Receipt,
  subjectSha256: string,
  sha256: Sha256,
): Receipt => {
  const { selfSha256: _seal, ...rest } = previous;
  return sealReceipt(
    { ...rest, decision: 'guard-only', documentSha256: subjectSha256, reason: '' },
    sha256,
  );
};

export const receiptFor = (
  target: Target,
  measurement: Measurement,
  previous: Receipt | undefined,
  decision: Decision,
  sha256: Sha256,
): Receipt =>
  sealReceipt(
    {
      baseline: baselineOf(previous),
      ...target.evidence,
      decision,
      document: target.subject.path,
      documentSha256: target.subject.sha256,
      fingerprint: target.answerer,
      measurement,
      reason: REASONED.includes(decision) ? reasonOf(target.policy) : '',
      schema: 2,
      setPath: target.probeSet.path,
      setSha256: target.probeSet.sha256,
    },
    sha256,
  );

export const withProblems = (verdict: Verdict, problems: readonly string[]): Verdict =>
  problems.length === 0
    ? verdict
    : { accepted: false, problems: [...verdict.problems, ...problems] };
