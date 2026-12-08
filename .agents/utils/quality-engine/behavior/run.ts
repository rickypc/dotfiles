import { unanimousDecision } from '../decide.js';
import { type EvaluationCase, evidenceNameOf } from '../evaluation-cases.js';
import { hasExactKeys, isRecord } from '../shared.js';
import {
  assertBehaviorRunOutputReference,
  assertMetadata,
  canonicalJson,
  isBehaviorRunId,
  isSha256,
  metadataFields,
  nonblankString,
  recordFields,
  scoreFields,
} from './run-metadata.js';
import {
  BEHAVIOR_RUN_OUTPUT_REFERENCE_SCHEMA_VERSION,
  BEHAVIOR_RUN_SCHEMA_VERSION,
  type BehaviorRunAssertion,
  type BehaviorRunAxisStatus,
  type BehaviorRunCase,
  type BehaviorRunCaseReceipt,
  type BehaviorRunCaseSessions,
  type BehaviorRunExpected,
  type BehaviorRunHardAssertionResult,
  type BehaviorRunHardAssertionStatus,
  type BehaviorRunMetadata,
  type BehaviorRunReceipt,
  type BehaviorRunSplit,
} from './run-types.js';

export {
  assertBehaviorRunOutputReference,
  canonicalJson,
  isBehaviorRunId,
} from './run-metadata.js';
export * from './run-types.js';

interface EvidencePayload {
  readonly diff: string;
  readonly output: string;
  readonly toolTrace: string;
}

const addAxisResult = (
  axes: Record<string, BehaviorRunAxisStatus>,
  axisEvidence: Record<string, string>,
  result: unknown,
  expectedAxes: readonly string[],
  caseId: string,
  evidence: EvidencePayload,
): void => {
  if (
    !isRecord(result)
    || !hasExactKeys(result, ['agreement', 'axis', 'evidence', 'status'])
    || !nonblankString(result.axis)
    || !nonblankString(result.evidence)
    || (result.status !== 'pass' && result.status !== 'fail')
    || (result.agreement !== 'agreed' && result.agreement !== 'disputed')
    || result.agreement !== 'agreed'
    || !expectedAxes.includes(result.axis)
    || axes[result.axis] !== undefined
    || ![evidence.output, evidence.diff, evidence.toolTrace].some((text) =>
      text.includes(result.evidence as string),
    )
  ) {
    throw new Error(`Behavior score has an invalid, duplicate, or uncited rubric axis: ${caseId}`);
  }
  axes[result.axis] = result.status;
  axisEvidence[result.axis] = result.evidence;
};

const addExpectedCase = (byId: Map<string, BehaviorRunCase>, item: BehaviorRunCase): void => {
  if (!nonblankString(item.id) || byId.has(item.id)) {
    throw new Error(`Behavior run case IDs must be nonblank and unique: ${item.id}`);
  }
  if (!nonblankString(item.taskFamily) || item.hardAssertions.length === 0) {
    throw new Error(`Behavior run case is incomplete: ${item.id}`);
  }
  const assertionIds = item.hardAssertions.map(({ id }) => id);
  const invalidAssertionIds = assertionIds.some((id) => !nonblankString(id));
  if (invalidAssertionIds || new Set(assertionIds).size !== assertionIds.length) {
    throw new Error(`Behavior run case hard assertion IDs must be nonblank and unique: ${item.id}`);
  }
  byId.set(item.id, item);
};

const axisResultsFor = (
  value: unknown,
  expectedAxes: readonly string[],
  caseId: string,
  evidence: EvidencePayload,
): {
  readonly axes: Readonly<Record<string, BehaviorRunAxisStatus>>;
  readonly axisEvidence: Readonly<Record<string, string>>;
} => {
  if (!Array.isArray(value) || value.length !== expectedAxes.length) {
    throw new Error(`Behavior score is missing one or more rubric axes: ${caseId}`);
  }
  const axes: Record<string, BehaviorRunAxisStatus> = {};
  const axisEvidence: Record<string, string> = {};
  value.forEach((result) => {
    addAxisResult(axes, axisEvidence, result, expectedAxes, caseId, evidence);
  });
  return { axes, axisEvidence };
};

export const evaluationMatrixFingerprintFor = (
  cases: readonly EvaluationCase[],
  sha256: (value: string) => string,
): string =>
  sha256(canonicalJson([...cases].sort((left, right) => left.id.localeCompare(right.id, 'en'))));

const evidenceDigestMatches = (
  value: unknown,
  digest: unknown,
  sha256: (value: string) => string,
): boolean => typeof value === 'string' && isSha256(digest) && sha256(value) === digest;

const evidenceFor = (evidence: EvidencePayload, kind: BehaviorRunAssertion['kind']): string =>
  evidence[evidenceNameOf(kind)];

const expectedSessionMap = (
  expected: BehaviorRunExpected,
  cases: ReadonlyMap<string, BehaviorRunCase>,
): Map<string, BehaviorRunCaseSessions> => {
  const selectedSessions = expected.sessions;
  if (selectedSessions.length !== cases.size) {
    throw new Error(
      `Behavior run requires one target and grader session pair per ${expected.split} case.`,
    );
  }
  const byCaseId = new Map<string, BehaviorRunCaseSessions>();
  const targetSessionIds = new Set<string>();
  const graderSessionIds = new Set<string>();
  for (const sessions of selectedSessions) {
    if (
      !nonblankString(sessions.caseId)
      || !nonblankString(sessions.targetSessionId)
      || !nonblankString(sessions.graderSessionId)
      || sessions.targetSessionId === sessions.graderSessionId
      || !cases.has(sessions.caseId)
      || byCaseId.has(sessions.caseId)
      || graderSessionIds.has(sessions.targetSessionId)
      || targetSessionIds.has(sessions.graderSessionId)
    ) {
      throw new Error(
        'Behavior run session metadata must map every case to one target and one separate grader session.',
      );
    }
    byCaseId.set(sessions.caseId, sessions);
    targetSessionIds.add(sessions.targetSessionId);
    graderSessionIds.add(sessions.graderSessionId);
  }
  return byCaseId;
};

const hardAssertionReceiptFrom = (
  value: unknown,
  evidence: EvidencePayload,
): BehaviorRunHardAssertionResult => {
  if (
    !isRecord(value)
    || !hasExactKeys(value, ['assertionId', 'evidence', 'expected', 'kind', 'status'])
    || !nonblankString(value.assertionId)
    || !nonblankString(value.evidence)
    || !nonblankString(value.expected)
    || ![
      'diff-contains',
      'diff-omits',
      'output-contains',
      'output-omits',
      'trace-contains',
      'trace-omits',
    ].includes(String(value.kind))
    || (value.status !== 'passed' && value.status !== 'failed')
  ) {
    throw new Error('Behavior aggregation input contains a malformed hard assertion result.');
  }
  const assertion = value as unknown as BehaviorRunAssertion & {
    readonly assertionId: string;
    readonly evidence: string;
    readonly status: BehaviorRunHardAssertionStatus;
  };
  const evidenceName = evidenceNameOf(assertion.kind);
  const contains = evidence[evidenceName].includes(assertion.expected);
  const expectedStatus = contains === assertion.kind.endsWith('contains') ? 'passed' : 'failed';
  const expectedEvidence = `${evidenceName} ${contains ? 'contains' : 'omits'} expected literal: ${assertion.expected}`;
  if (assertion.status !== expectedStatus || assertion.evidence !== expectedEvidence) {
    throw new Error('Behavior aggregation input hard assertion status disagrees with evidence.');
  }
  return assertion as BehaviorRunHardAssertionResult;
};

const hardAssertionResultFor = (
  actual: Record<string, unknown> | undefined,
  assertion: BehaviorRunAssertion,
  evaluationCase: BehaviorRunCase,
  evidence: EvidencePayload,
): BehaviorRunHardAssertionResult => {
  if (!actual) {
    throw new Error(
      `Behavior score hard assertion does not match the frozen case: ${evaluationCase.id}/${assertion.id}`,
    );
  }
  const evidenceName = evidenceNameOf(assertion.kind);
  const contains = evidenceFor(evidence, assertion.kind).includes(assertion.expected);
  const expectedStatus = contains === assertion.kind.endsWith('contains') ? 'passed' : 'failed';
  const expectedEvidence = `${evidenceName} ${contains ? 'contains' : 'omits'} expected literal: ${assertion.expected}`;
  if (actual.status !== expectedStatus || actual.evidence !== expectedEvidence) {
    throw new Error(
      `Behavior score hard assertion disagrees with captured evidence: ${evaluationCase.id}/${assertion.id}`,
    );
  }
  return {
    assertionId: assertion.id,
    evidence: actual.evidence as string,
    expected: assertion.expected,
    kind: assertion.kind,
    status: actual.status as BehaviorRunHardAssertionStatus,
  };
};

const behaviorRunCaseReceiptFields = [
  'axes',
  'axisEvidence',
  'caseId',
  'diff',
  'diffDigest',
  'graderSessionId',
  'hardAssertions',
  'hardAssertionsPass',
  'output',
  'outputDigest',
  'runId',
  'targetSessionId',
  'taskFamily',
  'toolTrace',
  'toolTraceDigest',
  'toolTraceEvidence',
] as const;

const assertBehaviorRunCaseReceiptShape: (
  value: unknown,
) => asserts value is Record<string, unknown> = (value) => {
  if (
    !isRecord(value)
    || !hasExactKeys(value, behaviorRunCaseReceiptFields)
    || !nonblankString(value.caseId)
    || !nonblankString(value.taskFamily)
    || !isBehaviorRunId(value.runId)
    || value.toolTraceEvidence !== 'reported-in-session'
    || typeof value.hardAssertionsPass !== 'boolean'
    || !nonblankString(value.targetSessionId)
    || !nonblankString(value.graderSessionId)
    || value.targetSessionId === value.graderSessionId
    || !Array.isArray(value.hardAssertions)
    || value.hardAssertions.length === 0
  ) {
    throw new Error('Behavior aggregation input has malformed or duplicate case evidence.');
  }
};

const behaviorRunResultRecordFrom = (
  value: unknown,
  split: BehaviorRunSplit,
): Record<string, unknown> => {
  if (!isRecord(value) || !hasExactKeys(value, recordFields)) {
    throw new Error('Behavior run result is malformed or uses an unsupported schema.');
  }
  const metadata = assertMetadata(value.metadata);
  const expectedSchemaVersion =
    metadata.outputReferenceVersion === 2
      ? BEHAVIOR_RUN_OUTPUT_REFERENCE_SCHEMA_VERSION
      : BEHAVIOR_RUN_SCHEMA_VERSION;
  if (value.schemaVersion !== expectedSchemaVersion) {
    throw new Error('Behavior run result schema does not match its output reference version.');
  }
  if (
    !nonblankString(value.caseId)
    || value.split !== split
    || !nonblankString(value.taskFamily)
    || !isBehaviorRunId(value.runId)
    || !nonblankString(value.targetSessionId)
    || !nonblankString(value.graderSessionId)
    || typeof value.output !== 'string'
    || typeof value.diff !== 'string'
    || typeof value.toolTrace !== 'string'
    || value.toolTraceEvidence !== 'reported-in-session'
    || !isSha256(value.outputDigest)
    || !isSha256(value.diffDigest)
    || !isSha256(value.toolTraceDigest)
  ) {
    throw new Error('Behavior run result has incomplete fields or invalid evidence hashes.');
  }
  return value;
};

const evidenceFromBehaviorRunCaseReceipt = (
  value: Record<string, unknown>,
  sha256: (value: string) => string,
): EvidencePayload => {
  if (
    typeof value.diff !== 'string'
    || typeof value.output !== 'string'
    || typeof value.toolTrace !== 'string'
    || !evidenceDigestMatches(value.diff, value.diffDigest, sha256)
    || !evidenceDigestMatches(value.output, value.outputDigest, sha256)
    || !evidenceDigestMatches(value.toolTrace, value.toolTraceDigest, sha256)
  ) {
    throw new Error('Behavior aggregation input has malformed or duplicate case evidence.');
  }
  if (
    !isRecord(value.axes)
    || !isRecord(value.axisEvidence)
    || Object.keys(value.axes).length === 0
    || Object.values(value.axes).some((status) => status !== 'pass' && status !== 'fail')
    || JSON.stringify(Object.keys(value.axes).sort())
      !== JSON.stringify(Object.keys(value.axisEvidence).sort())
    || Object.values(value.axisEvidence).some(
      (item) =>
        !nonblankString(item)
        || ![value.output as string, value.diff as string, value.toolTrace as string].some((text) =>
          text.includes(item),
        ),
    )
  ) {
    throw new Error('Behavior aggregation input has malformed or duplicate case evidence.');
  }
  return {
    diff: value.diff,
    output: value.output,
    toolTrace: value.toolTrace,
  };
};

const expectedRunDecision = (
  caseResults: readonly BehaviorRunCaseReceipt[],
): 'provisional' | 'reject' =>
  unanimousDecision(
    caseResults.flatMap(({ axes, hardAssertionsPass }) => [
      hardAssertionsPass ? 1 : 0,
      ...Object.values(axes).map((status) => (status === 'pass' ? 1 : 0)),
    ]),
    1,
  );

const hardAssertionReceiptsFrom = (
  value: readonly unknown[],
  evidence: EvidencePayload,
): readonly BehaviorRunHardAssertionResult[] => {
  const ids = new Set<string>();
  return value.map((item) => {
    const assertion = hardAssertionReceiptFrom(item, evidence);
    if (ids.has(assertion.assertionId)) {
      throw new Error('Behavior aggregation input has duplicate hard assertion IDs.');
    }
    ids.add(assertion.assertionId);
    return assertion;
  });
};

const behaviorRunCaseReceiptFrom = (
  value: unknown,
  sha256: (value: string) => string,
  caseIds: Set<string>,
  targetSessionIds: Set<string>,
  graderSessionIds: Set<string>,
  expectedMetadata: BehaviorRunMetadata,
): BehaviorRunCaseReceipt => {
  assertBehaviorRunCaseReceiptShape(value);
  if (value.runId !== expectedMetadata.runId) {
    throw new Error('Behavior aggregation case runId does not match its run receipt.');
  }
  assertBehaviorRunOutputReference(value.output as string, expectedMetadata);
  const evidence = evidenceFromBehaviorRunCaseReceipt(value, sha256);
  const hardAssertions = hardAssertionReceiptsFrom(
    value.hardAssertions as readonly unknown[],
    evidence,
  );
  if (value.hardAssertionsPass !== hardAssertions.every(({ status }) => status === 'passed')) {
    throw new Error('Behavior aggregation input hard assertion summary is inconsistent.');
  }
  if (
    caseIds.has(value.caseId as string)
    || value.targetSessionId === value.graderSessionId
    || graderSessionIds.has(value.targetSessionId as string)
    || targetSessionIds.has(value.graderSessionId as string)
  ) {
    throw new Error('Behavior aggregation input has malformed or duplicate case evidence.');
  }
  caseIds.add(value.caseId as string);
  targetSessionIds.add(value.targetSessionId as string);
  graderSessionIds.add(value.graderSessionId as string);
  return { ...value, hardAssertions } as unknown as BehaviorRunCaseReceipt;
};

export const behaviorRunReceiptForAggregation = (
  value: unknown,
  sha256: (value: string) => string,
): BehaviorRunReceipt => {
  const receiptFields = [
    'admission',
    'caseResults',
    'decision',
    'metadata',
    'resultsDigest',
    'schemaVersion',
    'split',
  ];
  if (!isRecord(value) || !hasExactKeys(value, receiptFields)) {
    throw new Error('Behavior aggregation input is not a complete run receipt.');
  }
  const metadata = assertMetadata(value.metadata);
  const expectedSchemaVersion =
    metadata.outputReferenceVersion === 2
      ? BEHAVIOR_RUN_OUTPUT_REFERENCE_SCHEMA_VERSION
      : BEHAVIOR_RUN_SCHEMA_VERSION;
  if (
    value.admission !== 'run-id-linked'
    || value.schemaVersion !== expectedSchemaVersion
    || !['challenge', 'train', 'validation'].includes(String(value.split))
    || !isSha256(value.resultsDigest)
    || !Array.isArray(value.caseResults)
    || value.caseResults.length === 0
    || (value.decision !== 'provisional' && value.decision !== 'reject')
  ) {
    throw new Error('Behavior aggregation input has invalid run receipt fields.');
  }
  const caseIds = new Set<string>();
  const targetSessionIds = new Set<string>();
  const graderSessionIds = new Set<string>();
  const caseResults = value.caseResults.map((result) =>
    behaviorRunCaseReceiptFrom(
      result,
      sha256,
      caseIds,
      targetSessionIds,
      graderSessionIds,
      metadata,
    ),
  );
  if (sha256(canonicalJson(caseResults)) !== value.resultsDigest) {
    throw new Error('Behavior aggregation result fingerprint does not match case results.');
  }
  const decision = expectedRunDecision(caseResults);
  if (value.decision !== decision) {
    throw new Error('Behavior aggregation input decision disagrees with its case outcomes.');
  }
  return {
    admission: 'run-id-linked',
    caseResults,
    decision,
    metadata,
    resultsDigest: value.resultsDigest,
    schemaVersion: expectedSchemaVersion,
    split: value.split as BehaviorRunSplit,
  };
};

const hardAssertionResultsFor = (
  value: unknown,
  evaluationCase: BehaviorRunCase,
  evidence: EvidencePayload,
): readonly BehaviorRunHardAssertionResult[] => {
  if (!Array.isArray(value) || value.length !== evaluationCase.hardAssertions.length) {
    throw new Error(`Behavior score hard assertions are incomplete: ${evaluationCase.id}`);
  }
  const results = new Map<string, Record<string, unknown>>();
  for (const result of value) {
    if (
      !isRecord(result)
      || !hasExactKeys(result, ['assertionId', 'evidence', 'status'])
      || !nonblankString(result.assertionId)
      || !nonblankString(result.evidence)
      || (result.status !== 'passed' && result.status !== 'failed')
      || results.has(result.assertionId)
    ) {
      throw new Error(
        `Behavior score has an invalid or duplicate hard assertion: ${evaluationCase.id}`,
      );
    }
    results.set(result.assertionId, result);
  }
  return evaluationCase.hardAssertions.map((assertion) =>
    hardAssertionResultFor(results.get(assertion.id), assertion, evaluationCase, evidence),
  );
};

const scoreFor = (
  value: unknown,
  evaluationCase: BehaviorRunCase,
  expected: BehaviorRunExpected,
  evidence: EvidencePayload,
): {
  readonly axes: Readonly<Record<string, BehaviorRunAxisStatus>>;
  readonly axisEvidence: Readonly<Record<string, string>>;
  readonly hardAssertions: readonly BehaviorRunHardAssertionResult[];
  readonly hardAssertionsPass: boolean;
} => {
  if (
    !isRecord(value)
    || !hasExactKeys(value, scoreFields)
    || value.caseId !== evaluationCase.id
    || value.matrixFingerprint !== expected.metadata.matrixFingerprint
    || value.sourceFingerprint !== expected.metadata.sourceFingerprint
  ) {
    throw new Error(
      `Behavior score is malformed or bound to different inputs: ${evaluationCase.id}`,
    );
  }
  const axisResults = axisResultsFor(value.axisResults, expected.axes, evaluationCase.id, evidence);
  const hardAssertions = hardAssertionResultsFor(value.hardAssertions, evaluationCase, evidence);
  return {
    axes: axisResults.axes,
    axisEvidence: axisResults.axisEvidence,
    hardAssertions,
    hardAssertionsPass: hardAssertions.every(({ status }) => status === 'passed'),
  };
};

const resultFor = (
  value: unknown,
  expected: BehaviorRunExpected,
  cases: ReadonlyMap<string, BehaviorRunCase>,
  sessions: ReadonlyMap<string, BehaviorRunCaseSessions>,
  sha256: (value: string) => string,
): BehaviorRunCaseReceipt => {
  const row = behaviorRunResultRecordFrom(value, expected.split);
  const metadata = assertMetadata(row.metadata);
  if (row.runId !== metadata.runId || row.runId !== expected.metadata.runId) {
    throw new Error(`Behavior run result runId does not match the frozen host run: ${row.caseId}`);
  }
  if (metadataFields.some((field) => metadata[field] !== expected.metadata[field])) {
    throw new Error(`Behavior run metadata does not match the frozen host run: ${row.caseId}`);
  }
  const evaluationCase = cases.get(row.caseId as string);
  const caseSessions = sessions.get(row.caseId as string);
  if (!evaluationCase || row.taskFamily !== evaluationCase.taskFamily) {
    throw new Error(`Behavior run contains an extra or mismatched case: ${row.caseId}`);
  }
  if (
    !caseSessions
    || row.targetSessionId !== caseSessions.targetSessionId
    || row.graderSessionId !== caseSessions.graderSessionId
    || row.targetSessionId === row.graderSessionId
  ) {
    throw new Error(
      `Behavior target and grader sessions are missing, reused, or mismatched: ${row.caseId}`,
    );
  }
  const evidence = {
    diff: row.diff as string,
    output: row.output as string,
    toolTrace: row.toolTrace as string,
  };
  assertBehaviorRunOutputReference(evidence.output, metadata);
  const expectedHashes = {
    diffDigest: sha256(row.diff as string),
    outputDigest: sha256(row.output as string),
    toolTraceDigest: sha256(row.toolTrace as string),
  };
  if (
    Object.keys(expectedHashes).some(
      (key) => expectedHashes[key as keyof typeof expectedHashes] !== row[key],
    )
  ) {
    throw new Error(`Behavior run evidence hash does not match captured data: ${row.caseId}`);
  }
  const score = scoreFor(row.score, evaluationCase, expected, evidence);
  return {
    axes: score.axes,
    axisEvidence: score.axisEvidence,
    caseId: evaluationCase.id,
    diff: row.diff as string,
    diffDigest: row.diffDigest as string,
    graderSessionId: caseSessions.graderSessionId,
    hardAssertions: score.hardAssertions,
    hardAssertionsPass: score.hardAssertionsPass,
    output: row.output as string,
    outputDigest: row.outputDigest as string,
    runId: row.runId as string,
    targetSessionId: caseSessions.targetSessionId,
    taskFamily: evaluationCase.taskFamily,
    toolTrace: row.toolTrace as string,
    toolTraceDigest: row.toolTraceDigest as string,
    toolTraceEvidence: 'reported-in-session',
  };
};

const validateAxes = (axes: readonly string[]): void => {
  if (axes.length !== 4 || axes.some((axis) => !nonblankString(axis))) {
    throw new Error('Behavior run requires the four nonblank frozen rubric axes.');
  }
  if (new Set(axes).size !== axes.length) {
    throw new Error('Behavior run rubric axes must be unique.');
  }
};

const expectedCaseMap = (expected: BehaviorRunExpected): Map<string, BehaviorRunCase> => {
  validateAxes(expected.axes);
  const selectedCases = expected.cases.filter((item) => item.split === expected.split);
  if (selectedCases.length === 0) {
    throw new Error(`Behavior run has no frozen ${expected.split} cases.`);
  }
  const byId = new Map<string, BehaviorRunCase>();
  selectedCases.forEach((item) => {
    addExpectedCase(byId, item);
  });
  return byId;
};

export const buildBehaviorRunReceipt = (
  content: string,
  expected: BehaviorRunExpected,
  sha256: (value: string) => string,
): BehaviorRunReceipt => {
  const metadata = assertMetadata(expected.metadata);
  const cases = expectedCaseMap(expected);
  const sessions = expectedSessionMap(expected, cases);
  const lines = content.split(/\r?\n/u);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  if (lines.length === 0 || lines.some((line) => line.trim().length === 0)) {
    throw new Error('Behavior run JSONL must contain one nonblank result per line.');
  }
  const results = new Map<string, BehaviorRunCaseReceipt>();
  lines.forEach((line, index) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`Behavior run JSONL line ${index + 1} is not valid JSON.`);
    }
    const result = resultFor(parsed, expected, cases, sessions, sha256);
    if (results.has(result.caseId)) {
      throw new Error(`Behavior run contains a duplicate case id: ${result.caseId}`);
    }
    results.set(result.caseId, result);
  });
  const missing = [...cases.keys()].filter((caseId) => !results.has(caseId));
  if (missing.length > 0 || results.size !== cases.size) {
    throw new Error(`Behavior run is incomplete; missing cases: ${missing.join(', ') || 'none'}.`);
  }
  const caseResults = [...cases.keys()].map(
    (caseId) => results.get(caseId) as BehaviorRunCaseReceipt,
  );
  const allPassed = caseResults.every(
    ({ axes, hardAssertionsPass }) =>
      hardAssertionsPass && expected.axes.every((axis) => axes[axis] === 'pass'),
  );
  const resultsDigest = sha256(canonicalJson(caseResults));
  if (!isSha256(resultsDigest)) {
    throw new Error('Behavior run result fingerprint must be a lowercase SHA-256 value.');
  }
  return {
    admission: 'run-id-linked',
    caseResults,
    decision: allPassed ? 'provisional' : 'reject',
    metadata,
    resultsDigest,
    schemaVersion:
      metadata.outputReferenceVersion === 2
        ? BEHAVIOR_RUN_OUTPUT_REFERENCE_SCHEMA_VERSION
        : BEHAVIOR_RUN_SCHEMA_VERSION,
    split: expected.split,
  };
};
