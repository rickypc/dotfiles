import { hasExactKeys, isRecord } from '../shared.js';
import type { BehaviorRunMetadata } from './run-types.js';

export const legacyMetadataFields = [
  'candidateId',
  'evaluationId',
  'graderModelId',
  'graderPromptVersion',
  'graderRuntimeId',
  'manifestFingerprint',
  'matrixFingerprint',
  'modelId',
  'ownerId',
  'reflectionPromptVersion',
  'runId',
  'runIndex',
  'runnerVersion',
  'rubricFingerprint',
  'sourceFingerprint',
  'targetRuntimeId',
  'taskPromptVersion',
] as const;

export const metadataFields = [...legacyMetadataFields, 'outputReferenceVersion'] as const;

export const metadataFingerprintFields = [
  'manifestFingerprint',
  'matrixFingerprint',
  'rubricFingerprint',
  'sourceFingerprint',
] as const;

export const metadataStringFields = [
  'candidateId',
  'evaluationId',
  'graderModelId',
  'graderPromptVersion',
  'graderRuntimeId',
  'modelId',
  'ownerId',
  'reflectionPromptVersion',
  'runId',
  'runnerVersion',
  'targetRuntimeId',
  'taskPromptVersion',
] as const;

export const recordFields = [
  'caseId',
  'diff',
  'diffDigest',
  'graderSessionId',
  'metadata',
  'output',
  'outputDigest',
  'runId',
  'schemaVersion',
  'score',
  'split',
  'taskFamily',
  'targetSessionId',
  'toolTraceEvidence',
  'toolTrace',
  'toolTraceDigest',
] as const;

export const scoreFields = [
  'axisResults',
  'caseId',
  'hardAssertions',
  'matrixFingerprint',
  'sourceFingerprint',
] as const;

export const assertBehaviorRunOutputReference = (
  output: string,
  metadata: Pick<BehaviorRunMetadata, 'outputReferenceVersion' | 'runId' | 'runIndex'>,
): void => {
  if (metadata.outputReferenceVersion !== 2) {
    return;
  }
  const lines = output.split(/\r?\n/u);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  const runReference = `run-${metadata.runIndex}-${metadata.runId}`;
  const acceptedReferences = new Set([`runId: ${runReference}`, `runId: \`${runReference}\``]);
  if (lines.filter((line) => acceptedReferences.has(line)).length !== 1) {
    throw new Error(
      'Behavior run output must contain exactly one standalone runIndex-linked runId reference.',
    );
  }
};

const assertMetadataShape = (value: unknown): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw new Error(
      'Behavior run metadata is missing required fields or contains unsupported fields.',
    );
  }
  const expectedFields =
    value.outputReferenceVersion === undefined ? legacyMetadataFields : metadataFields;
  if (!hasExactKeys(value, expectedFields)) {
    throw new Error(
      'Behavior run metadata is missing required fields or contains unsupported fields.',
    );
  }
  return value;
};

export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error('Behavior run result cannot be canonically serialized.');
  }
  return serialized;
};

export const isBehaviorRunId = (value: unknown): value is string =>
  typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value);

export const isSha256 = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

export const nonblankString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const assertMetadataValues = (value: Record<string, unknown>): void => {
  if (value.outputReferenceVersion !== undefined && value.outputReferenceVersion !== 2) {
    throw new Error('Behavior run metadata outputReferenceVersion must be 2 when present.');
  }
  if (!Number.isInteger(value.runIndex) || Number(value.runIndex) < 1) {
    throw new Error('Behavior run metadata runIndex must be a positive integer.');
  }
  if (metadataFingerprintFields.some((field) => !isSha256(value[field]))) {
    throw new Error('Behavior run metadata fingerprints must be lowercase SHA-256 values.');
  }
  if (metadataStringFields.some((field) => !nonblankString(value[field]))) {
    throw new Error('Behavior run metadata string fields must be nonblank.');
  }
  if (!isBehaviorRunId(value.evaluationId)) {
    throw new Error('Behavior run metadata evaluationId must be a UUIDv4.');
  }
  if (!isBehaviorRunId(value.runId)) {
    throw new Error('Behavior run metadata runId must be a fresh UUIDv4.');
  }
};

export const assertMetadata = (value: unknown): BehaviorRunMetadata => {
  const metadata = assertMetadataShape(value);
  assertMetadataValues(metadata);
  return metadata as unknown as BehaviorRunMetadata;
};
