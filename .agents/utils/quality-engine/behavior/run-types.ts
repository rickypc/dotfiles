export const BEHAVIOR_RUN_SCHEMA_VERSION = 8 as const;
export const BEHAVIOR_RUN_OUTPUT_REFERENCE_SCHEMA_VERSION = 9 as const;
export const BEHAVIOR_RUNS_PER_CASE = 3 as const;

export interface BehaviorRunAggregateCaseReceipt {
  readonly axes: Readonly<Record<string, BehaviorRunSampleSummary<BehaviorRunAxisStatus>>>;
  readonly axisEvidence: Readonly<Record<string, readonly string[]>>;
  readonly caseId: string;
  readonly hardAssertionEvidence: Readonly<Record<string, readonly string[]>>;
  readonly hardAssertions: Readonly<
    Record<string, BehaviorRunSampleSummary<BehaviorRunHardAssertionStatus>>
  >;
  readonly hardAssertionsPass: BehaviorRunSampleSummary<boolean>;
  readonly runEvidence: readonly {
    readonly diffDigest: string;
    readonly graderSessionId: string;
    readonly outputDigest: string;
    readonly runId: string;
    readonly runIndex: number;
    readonly targetSessionId: string;
    readonly toolTraceEvidence: 'reported-in-session';
    readonly toolTraceDigest: string;
  }[];
  readonly taskFamily: string;
}

export interface BehaviorRunAggregateReceipt {
  readonly admission: 'run-id-linked';
  readonly aggregateDigest: string;
  readonly caseResults: readonly BehaviorRunAggregateCaseReceipt[];
  readonly decision: 'provisional' | 'reject';
  readonly evaluationId: string;
  readonly metadata: Omit<BehaviorRunMetadata, 'outputReferenceVersion' | 'runId' | 'runIndex'>;
  readonly ownerId: string;
  readonly requiredRuns: number;
  readonly runResults: readonly {
    readonly resultsDigest: string;
    readonly runId: string;
    readonly runIndex: number;
  }[];
  readonly schemaVersion: 3;
  readonly split: BehaviorRunSplit;
}

export type BehaviorRunAgreement = 'agreed' | 'disputed';

export interface BehaviorRunAssertion {
  readonly expected: string;
  readonly id: string;
  readonly kind:
    | 'diff-contains'
    | 'diff-omits'
    | 'output-contains'
    | 'output-omits'
    | 'trace-contains'
    | 'trace-omits';
}

export type BehaviorRunAxisStatus = 'fail' | 'pass';

export interface BehaviorRunCase {
  readonly hardAssertions: readonly BehaviorRunAssertion[];
  readonly id: string;
  readonly split: BehaviorRunSplit;
  readonly taskFamily: string;
}

export interface BehaviorRunCaseReceipt {
  readonly axes: Readonly<Record<string, BehaviorRunAxisStatus>>;
  readonly axisEvidence: Readonly<Record<string, string>>;
  readonly caseId: string;
  readonly diff: string;
  readonly diffDigest: string;
  readonly graderSessionId: string;
  readonly hardAssertions: readonly BehaviorRunHardAssertionResult[];
  readonly hardAssertionsPass: boolean;
  readonly output: string;
  readonly outputDigest: string;
  readonly runId: string;
  readonly targetSessionId: string;
  readonly taskFamily: string;
  readonly toolTrace: string;
  readonly toolTraceDigest: string;
  readonly toolTraceEvidence: 'reported-in-session';
}

export interface BehaviorRunCaseSessions {
  readonly caseId: string;
  readonly graderSessionId: string;
  readonly targetSessionId: string;
}

export interface BehaviorRunExpected {
  readonly axes: readonly string[];
  readonly cases: readonly BehaviorRunCase[];
  readonly metadata: BehaviorRunMetadata;
  readonly sessions: readonly BehaviorRunCaseSessions[];
  readonly split: BehaviorRunSplit;
}

export interface BehaviorRunHardAssertionResult {
  readonly assertionId: string;
  readonly evidence: string;
  readonly expected: string;
  readonly kind: BehaviorRunAssertion['kind'];
  readonly status: BehaviorRunHardAssertionStatus;
}

export type BehaviorRunHardAssertionStatus = 'failed' | 'passed';

export interface BehaviorRunMetadata {
  readonly candidateId: string;
  readonly evaluationId: string;
  readonly graderModelId: string;
  readonly graderPromptVersion: string;
  readonly graderRuntimeId: string;
  readonly manifestFingerprint: string;
  readonly matrixFingerprint: string;
  readonly modelId: string;
  readonly outputReferenceVersion?: 2;
  readonly ownerId: string;
  readonly reflectionPromptVersion: string;
  readonly rubricFingerprint: string;
  readonly runId: string;
  readonly runIndex: number;
  readonly runnerVersion: string;
  readonly sourceFingerprint: string;
  readonly targetRuntimeId: string;
  readonly taskPromptVersion: string;
}

export interface BehaviorRunReceipt {
  readonly admission: 'run-id-linked';
  readonly caseResults: readonly BehaviorRunCaseReceipt[];
  readonly decision: 'provisional' | 'reject';
  readonly metadata: BehaviorRunMetadata;
  readonly resultsDigest: string;
  readonly schemaVersion:
    | typeof BEHAVIOR_RUN_OUTPUT_REFERENCE_SCHEMA_VERSION
    | typeof BEHAVIOR_RUN_SCHEMA_VERSION;
  readonly split: BehaviorRunSplit;
}

export interface BehaviorRunSampleSummary<T> {
  readonly outcomes: readonly T[];
  readonly passCount: number;
  readonly passRate: number;
  readonly sampleVariance: number;
}

export type BehaviorRunSplit = 'challenge' | 'train' | 'validation';
