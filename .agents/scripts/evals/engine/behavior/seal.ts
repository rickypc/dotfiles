import { evidenceNameOf } from '../evaluation-cases.js';
import { parseLedgerText, type SealedRow, sealRow } from '../ledger.js';
import type { Sha256 } from '../seal.js';
import { isRecord } from '../shared.js';
import type { BehaviorRunAssertion } from './run.js';
import { canonicalJson, isBehaviorRunId } from './run.js';

export interface SealCapture {
  readonly diff: string;
  readonly echoedRunId: string;
  readonly output: string;
  readonly runId: string;
  readonly sessionId: string;
  readonly toolTrace: string;
}

export interface SealLine {
  readonly assertions: readonly { readonly id: string; readonly status: 'failed' | 'passed' }[];
  readonly caseId: string;
  readonly documentSha256: string;
  readonly passed: boolean;
  readonly runId: string;
  readonly schema: 1;
  readonly sessionId: string;
  readonly transcriptSha256: string;
}

const evidenceOf = (capture: SealCapture, kind: BehaviorRunAssertion['kind']): string =>
  capture[evidenceNameOf(kind)];

const isText = (value: unknown): value is string => typeof value === 'string';

export const parseCapture = (value: unknown): SealCapture => {
  if (
    !isRecord(value)
    || !isText(value.runId)
    || !isText(value.echoedRunId)
    || !isText(value.sessionId)
    || !isText(value.output)
    || !isText(value.toolTrace)
    || !isText(value.diff)
  ) {
    throw new Error(
      'The capture envelope needs runId, echoedRunId, sessionId, output, toolTrace, and diff.',
    );
  }
  if (!isBehaviorRunId(value.runId) || value.echoedRunId !== value.runId) {
    throw new Error('The capture does not echo the caller-generated runId.');
  }
  if (value.sessionId.trim() === '') {
    throw new Error('The capture envelope has no target session id.');
  }
  return {
    diff: value.diff,
    echoedRunId: value.echoedRunId,
    output: value.output,
    runId: value.runId,
    sessionId: value.sessionId,
    toolTrace: value.toolTrace,
  };
};

// The seal file is one sealed ledger holding two row kinds: case seals (schema 1) and aggregate
// receipts (schemaVersion). Only case seals decide whether a case is sealed; every row is verified.
export const parseSealLines = (text: string, sha256: Sha256): readonly (SealLine & SealedRow)[] =>
  parseLedgerText<SealedRow & Record<string, unknown>>(text, 'behavior-seals.jsonl', sha256)
    .filter((row) => row.schema === 1)
    .map((row) => {
      if (!isText(row.caseId)) {
        throw new Error('A behavior seal line is malformed.');
      }
      return row as unknown as SealLine & SealedRow;
    });

// The hard assertions are literal checks over the captured output, trace, and diff. No model grades
// them, so the verdict depends only on the target's captured evidence.
export const sealCase = (input: {
  readonly capture: SealCapture;
  readonly caseId: string;
  readonly documentSha256: string;
  readonly hardAssertions: readonly BehaviorRunAssertion[];
  readonly sha256: (text: string) => string;
}): SealLine => {
  if (input.hardAssertions.length === 0) {
    throw new Error(`Behavior case ${input.caseId} has no hard assertions to seal.`);
  }
  const assertions = input.hardAssertions.map((assertion) => {
    const contains = evidenceOf(input.capture, assertion.kind).includes(assertion.expected);
    const status: 'failed' | 'passed' =
      contains === assertion.kind.endsWith('contains') ? 'passed' : 'failed';
    return { id: assertion.id, status };
  });
  const { diff, output, toolTrace } = input.capture;
  return {
    assertions,
    caseId: input.caseId,
    documentSha256: input.documentSha256,
    passed: assertions.every(({ status }) => status === 'passed'),
    runId: input.capture.runId,
    schema: 1,
    sessionId: input.capture.sessionId,
    transcriptSha256: input.sha256(canonicalJson({ diff, output, toolTrace })),
  };
};

export const sealedLineFor = (line: SealLine, sha256: Sha256): SealLine & SealedRow =>
  sealRow(`seal-${line.caseId}`, line, sha256);

// Cases with no passing seal bound to this exact document text. The latest seal per case wins.
export const unsealedCases = (
  lines: readonly SealLine[],
  caseIds: readonly string[],
  documentSha256: string,
): readonly string[] =>
  caseIds.filter((caseId) => {
    const latest = [...lines]
      .reverse()
      .find((line) => line.caseId === caseId && line.documentSha256 === documentSha256);
    return latest?.passed !== true;
  });
