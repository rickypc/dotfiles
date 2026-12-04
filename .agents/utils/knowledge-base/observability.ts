import { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { CheckResult } from '../contracts.js';
import {
  evaluateMatrix,
  type MatrixCase,
  type MatrixEvidence,
  matrixFingerprintFor,
} from '../quality-engine/matrix.js';

export interface AccessEventInput {
  readonly ablationDelta?: 'uplift' | 'harm' | 'no-difference';
  readonly contentHash?: string;
  readonly criteriaHash?: string;
  readonly eventType: AccessEventType;
  readonly evidenceHash?: string;
  readonly feedback?: 'helpful' | 'harmful';
  readonly occurredAt?: string;
  readonly orderedHits?: readonly SearchAccessHit[];
  readonly outcome?: 'success' | 'failure' | 'unknown';
  readonly query?: string;
  readonly resourceId?: string;
  readonly resourceType?: KnowledgeResourceType;
  readonly sessionId?: string;
  readonly studyId?: string;
  readonly tokenCount?: number;
  readonly tokenizer?: string;
  readonly verifierId?: string;
}

export type AccessEventType =
  | 'search'
  | 'read'
  | 'injection'
  | 'skill-discovered'
  | 'skill-loaded'
  | 'skill-invoked'
  | 'application'
  | 'session-outcome'
  | 'user-feedback'
  | 'ablation';

export interface AdmissionJudgmentInput {
  readonly contentHash: string;
  readonly matrixFingerprint: string;
  readonly path: string;
  readonly results: readonly CheckResult[];
  readonly verdict: 'admitted' | 'rejected';
}

export interface KnowledgeAdmissionInput {
  readonly body: string;
  readonly evidence: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly renderedContent: string;
}

export interface KnowledgeAdmissionReceipt {
  readonly admitted: boolean;
  readonly contentHash: string;
  readonly matrixFingerprint: string;
  readonly results: readonly CheckResult[];
  readonly score: { readonly passed: number; readonly total: number };
  readonly verdict: 'admitted' | 'rejected';
}

export interface KnowledgeBaseRead {
  readonly content: string;
  readonly contentHash: string;
  readonly path: string;
  readonly resourceType: 'knowledge';
  readonly sessionId?: string;
}

export type KnowledgeResourceType = 'knowledge' | 'skill' | 'other';

export interface ResourceUsefulnessJudgment {
  readonly contentHash: string | null;
  readonly evidence: readonly UsefulnessEvidence[];
  readonly resourceId: string;
  readonly resourceType: KnowledgeResourceType;
  readonly verdict: UsefulnessVerdict;
}

export interface SearchAccessHit {
  readonly contentHash?: string;
  readonly resourceId: string;
  readonly resourceType: KnowledgeResourceType;
  readonly title?: string;
}

export interface SearchAccessInput {
  readonly orderedHits: readonly SearchAccessHit[];
  readonly query: string;
  readonly sessionId?: string;
}

export interface SessionAccessReportEvent {
  readonly ablationDelta: 'uplift' | 'harm' | 'no-difference' | null;
  readonly contentHash: string | null;
  readonly criteriaHash: string | null;
  readonly eventId: string;
  readonly eventType: AccessEventType;
  readonly evidenceHash: string | null;
  readonly feedback: 'helpful' | 'harmful' | null;
  readonly occurredAt: string;
  readonly orderedHits: readonly SearchAccessHit[];
  readonly outcome: string | null;
  readonly query: string | null;
  readonly resourceId: string | null;
  readonly resourceType: KnowledgeResourceType | null;
  readonly sessionId: string;
  readonly studyId: string | null;
  readonly tokenCount: number | null;
  readonly tokenizer: string | null;
  readonly verifierId: string | null;
}

export interface SessionUsefulnessReceipt {
  readonly eventCount: number;
  readonly matrixFingerprint: string;
  readonly resources: readonly ResourceUsefulnessJudgment[];
  readonly sessionId: string;
}

interface StoredEvent {
  readonly ablation_delta: 'uplift' | 'harm' | 'no-difference' | null;
  readonly content_hash: string | null;
  readonly event_id: string;
  readonly event_type: AccessEventType;
  readonly feedback: 'helpful' | 'harmful' | null;
  readonly occurred_at: string;
  readonly outcome: 'success' | 'failure' | 'unknown' | null;
  readonly resource_id: string | null;
  readonly resource_type: KnowledgeResourceType | null;
  readonly session_id: string;
}

interface StoredSearchHit {
  readonly content_hash: string | null;
  readonly event_id: string;
  readonly occurred_at: string;
  readonly rank: number;
  readonly resource_id: string;
  readonly resource_type: KnowledgeResourceType;
  readonly title: string | null;
}

export interface UsefulnessEvidence {
  readonly contentHash: string | null;
  readonly eventId: string;
  readonly eventType: AccessEventType;
  readonly occurredAt: string;
  readonly rank?: number;
}

export type UsefulnessVerdict =
  | 'confirmed-helpful'
  | 'confirmed-harmful'
  | 'ablation-uplift-observed'
  | 'ablation-harm-observed'
  | 'applied'
  | 'outcome-associated'
  | 'injected-unverified'
  | 'skill-discovered-not-loaded'
  | 'skill-invoked-unverified'
  | 'skill-loaded-not-invoked'
  | 'read-not-injected'
  | 'retrieved-not-read'
  | 'unknown';

const databasePathFor = (kbRoot: string): string => {
  if (!kbRoot.startsWith('/') || kbRoot.trim() !== kbRoot) {
    throw new Error('Knowledge-base telemetry requires an absolute KB root.');
  }
  return `${kbRoot.replace(/\/$/u, '')}/.knowledge-base/telemetry.sqlite`;
};

const evidenceValuesForEvent = (event: AccessEventInput) => [
  event.feedback ?? null,
  event.ablationDelta ?? null,
  event.verifierId ?? null,
  event.evidenceHash ?? null,
  event.studyId ?? null,
  event.criteriaHash ?? null,
];

const nonBlank = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const occurredAtFor = (event: AccessEventInput): string => {
  const occurredAt = event.occurredAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(occurredAt))) {
    throw new Error('Access event occurredAt must be an ISO-compatible date.');
  }
  return occurredAt;
};

const openDatabase = async (kbRoot: string): Promise<Database> => {
  const path = databasePathFor(kbRoot);
  await mkdir(dirname(path), { recursive: true });
  const database = new Database(path, { create: true, strict: true });
  database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA recursive_triggers = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS access_events (
      event_id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      event_type TEXT NOT NULL,
      session_id TEXT NOT NULL,
      query_text TEXT,
      query_hash TEXT,
      resource_type TEXT,
      resource_id TEXT,
      content_hash TEXT,
      token_count INTEGER,
      tokenizer TEXT,
      outcome TEXT,
      feedback TEXT,
      ablation_delta TEXT,
      verifier_id TEXT,
      evidence_hash TEXT,
      study_id TEXT,
      criteria_hash TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS search_hits (
      event_id TEXT NOT NULL REFERENCES access_events(event_id),
      rank INTEGER NOT NULL CHECK (rank > 0),
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      content_hash TEXT,
      title TEXT,
      PRIMARY KEY (event_id, rank)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS admission_judgments (
      judgment_id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      concept_path TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      matrix_fingerprint TEXT NOT NULL,
      verdict TEXT NOT NULL CHECK (verdict IN ('admitted', 'rejected')),
      checks_json TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS usefulness_judgments (
      judgment_id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      session_id TEXT NOT NULL,
      resource_type TEXT,
      resource_id TEXT,
      content_hash TEXT,
      matrix_fingerprint TEXT NOT NULL,
      verdict TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      event_count INTEGER NOT NULL CHECK (event_count >= 0)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS access_events_session_time
      ON access_events(session_id, occurred_at, event_id);
    CREATE INDEX IF NOT EXISTS access_events_resource_time
      ON access_events(resource_type, resource_id, occurred_at);
    CREATE TRIGGER IF NOT EXISTS access_events_no_update
      BEFORE UPDATE ON access_events BEGIN
        SELECT RAISE(ABORT, 'access events are append-only');
      END;
    CREATE TRIGGER IF NOT EXISTS access_events_no_delete
      BEFORE DELETE ON access_events BEGIN
        SELECT RAISE(ABORT, 'access events are append-only');
      END;
    CREATE TRIGGER IF NOT EXISTS search_hits_no_update
      BEFORE UPDATE ON search_hits BEGIN
        SELECT RAISE(ABORT, 'search hits are append-only');
      END;
    CREATE TRIGGER IF NOT EXISTS search_hits_no_delete
      BEFORE DELETE ON search_hits BEGIN
        SELECT RAISE(ABORT, 'search hits are append-only');
      END;
    CREATE TRIGGER IF NOT EXISTS admission_judgments_no_update
      BEFORE UPDATE ON admission_judgments BEGIN
        SELECT RAISE(ABORT, 'admission judgments are append-only');
      END;
    CREATE TRIGGER IF NOT EXISTS admission_judgments_no_delete
      BEFORE DELETE ON admission_judgments BEGIN
        SELECT RAISE(ABORT, 'admission judgments are append-only');
      END;
    CREATE TRIGGER IF NOT EXISTS usefulness_judgments_no_update
      BEFORE UPDATE ON usefulness_judgments BEGIN
        SELECT RAISE(ABORT, 'usefulness judgments are append-only');
      END;
    CREATE TRIGGER IF NOT EXISTS usefulness_judgments_no_delete
      BEFORE DELETE ON usefulness_judgments BEGIN
        SELECT RAISE(ABORT, 'usefulness judgments are append-only');
      END;
  `);
  return database;
};

const recordValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const redactQuery = (query: string): string => {
  const limited = query.slice(0, 512);
  return (
    limited
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/giu, 'Bearer [REDACTED]')
      .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})\b/gu, '[REDACTED]')
      // biome-ignore lint/security/noSecrets: This regex redacts credential-shaped text; it is not a credential.
      .replace(/\b(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*[^\s,;]+/giu, '$1=[REDACTED]')
  );
};

const resourceValuesForEvent = (event: AccessEventInput) => [
  event.resourceType ?? null,
  event.resourceId ?? null,
  event.contentHash ?? null,
  event.tokenCount ?? null,
  event.tokenizer ?? null,
  event.outcome ?? null,
];

const sessionIdFor = (event: AccessEventInput): string => {
  const sessionId = event.sessionId?.trim() || 'unattributed';
  if (event.eventType !== 'search' && event.eventType !== 'read' && sessionId === 'unattributed') {
    throw new Error(`${event.eventType} access events require a session ID.`);
  }
  return sessionId;
};

const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

const validateTokenCount = (event: AccessEventInput): void => {
  if (
    event.tokenCount !== undefined
    && (!Number.isSafeInteger(event.tokenCount) || event.tokenCount < 0)
  ) {
    throw new Error('Access event tokenCount must be a nonnegative integer.');
  }
  if (event.tokenCount !== undefined && !nonBlank(event.tokenizer)) {
    throw new Error('Access event tokenizer is required when tokenCount is provided.');
  }
};

const insertEvent = (database: Database, event: AccessEventInput): string => {
  const eventId = randomUUID();
  const occurredAt = occurredAtFor(event);
  const sessionId = sessionIdFor(event);
  validateTokenCount(event);

  database
    .query(`
    INSERT INTO access_events (
      event_id, occurred_at, event_type, session_id, resource_type, resource_id,
      content_hash, token_count, tokenizer, outcome, feedback, ablation_delta,
      verifier_id, evidence_hash, study_id, criteria_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
    .run(
      eventId,
      occurredAt,
      event.eventType,
      sessionId,
      ...resourceValuesForEvent(event),
      ...evidenceValuesForEvent(event),
    );
  return eventId;
};

const validHash = (value: string): boolean => /^[0-9a-f]{64}$/u.test(value);

const validResourceType = (value: unknown): value is KnowledgeResourceType =>
  value === 'knowledge' || value === 'skill' || value === 'other';

export const recordSearchAccess = async (
  kbRoot: string,
  input: SearchAccessInput,
): Promise<string> => {
  if (!nonBlank(input.query)) {
    throw new Error('A search access event requires its query.');
  }
  if (
    input.sessionId !== undefined
    && (!nonBlank(input.sessionId) || input.sessionId.length > 200)
  ) {
    throw new Error('Search access sessionId must be a nonblank identifier up to 200 characters.');
  }
  const database = await openDatabase(kbRoot);
  const query = redactQuery(input.query);
  const transaction = database.transaction(() => {
    const eventId = randomUUID();
    database
      .query(`
      INSERT INTO access_events (
        event_id, occurred_at, event_type, session_id, query_text, query_hash
      ) VALUES (?, ?, 'search', ?, ?, ?)
    `)
      .run(
        eventId,
        new Date().toISOString(),
        input.sessionId?.trim() || 'unattributed',
        query,
        sha256(query.toLocaleLowerCase('en-US')),
      );
    const insertHit = database.query(`
      INSERT INTO search_hits (event_id, rank, resource_type, resource_id, content_hash, title)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    input.orderedHits.forEach((hit, index) => {
      if (!validResourceType(hit.resourceType) || !nonBlank(hit.resourceId)) {
        throw new Error(`Search result ${index + 1} has an invalid resource type or ID.`);
      }
      if (hit.contentHash !== undefined && !validHash(hit.contentHash)) {
        throw new Error(`Search result ${index + 1} has an invalid content hash.`);
      }
      insertHit.run(
        eventId,
        index + 1,
        hit.resourceType,
        hit.resourceId,
        hit.contentHash ?? null,
        hit.title?.slice(0, 512) ?? null,
      );
    });
    return eventId;
  });
  try {
    return transaction();
  } finally {
    database.close();
  }
};

export const recordAccessEvent = async (
  kbRoot: string,
  input: AccessEventInput,
): Promise<string> => {
  const event = parseAccessEvent(input);
  if (event.eventType === 'search') {
    return recordSearchAccess(kbRoot, {
      orderedHits: event.orderedHits ?? [],
      query: event.query ?? '',
      ...(event.sessionId ? { sessionId: event.sessionId } : {}),
    });
  }
  const database = await openDatabase(kbRoot);
  try {
    return database.transaction(() => insertEvent(database, event))();
  } finally {
    database.close();
  }
};

const eventTypes = new Set<AccessEventType>([
  'search',
  'read',
  'injection',
  'skill-discovered',
  'skill-loaded',
  'skill-invoked',
  'application',
  'session-outcome',
  'user-feedback',
  'ablation',
]);

const allowedEventFields = new Set([
  'ablationDelta',
  'contentHash',
  'criteriaHash',
  'evidenceHash',
  'eventType',
  'feedback',
  'occurredAt',
  'orderedHits',
  'outcome',
  'query',
  'resourceId',
  'resourceType',
  'sessionId',
  'studyId',
  'tokenCount',
  'tokenizer',
  'verifierId',
]);

const hasRequiredResourceHash = (event: AccessEventInput): boolean =>
  event.eventType === 'skill-discovered' || validHash(event.contentHash ?? '');

const hasRequiredSession = (event: AccessEventInput): boolean =>
  (event.eventType !== 'injection' && event.eventType !== 'application')
  || nonBlank(event.sessionId);

const hasResourceIdentity = (event: AccessEventInput): boolean =>
  nonBlank(event.resourceId) && validResourceType(event.resourceType);

const hasValidSkillResource = (event: AccessEventInput): boolean =>
  !event.eventType.startsWith('skill-') || event.resourceType === 'skill';

const parseAblationEvent = (event: AccessEventInput): AccessEventInput => {
  if (
    !nonBlank(event.sessionId)
    || !validResourceType(event.resourceType)
    || !nonBlank(event.resourceId)
    || !validHash(event.contentHash ?? '')
    || !['uplift', 'harm', 'no-difference'].includes(event.ablationDelta ?? '')
    || !nonBlank(event.studyId)
    || !validHash(event.criteriaHash ?? '')
    || !validHash(event.evidenceHash ?? '')
  ) {
    throw new Error(
      'Ablation events require session, resource, delta, study, criteria, and evidence identifiers.',
    );
  }
  return event;
};

const parseEventObject = (value: unknown): AccessEventInput => {
  if (!recordValue(value) || Object.keys(value).some((field) => !allowedEventFields.has(field))) {
    throw new Error('Access event must be an object containing only documented telemetry fields.');
  }
  const eventType = value.eventType;
  if (typeof eventType !== 'string' || !eventTypes.has(eventType as AccessEventType)) {
    throw new Error(`Access event eventType must be one of: ${[...eventTypes].join(', ')}.`);
  }
  return value as unknown as AccessEventInput;
};

const parseResourceEvent = (event: AccessEventInput): AccessEventInput => {
  if (!hasResourceIdentity(event)) {
    throw new Error(`${event.eventType} events require resourceType and resourceId.`);
  }
  if (!hasRequiredResourceHash(event)) {
    throw new Error(`${event.eventType} events require the exact contentHash.`);
  }
  if (!hasValidSkillResource(event)) {
    throw new Error(`${event.eventType} events must use resourceType=skill.`);
  }
  if (!hasRequiredSession(event)) {
    const eventName = event.eventType === 'injection' ? 'Injection' : 'Application';
    throw new Error(`${eventName} events require a sessionId.`);
  }
  return event;
};

const parseSearchEvent = (event: AccessEventInput): AccessEventInput => {
  if (!nonBlank(event.query)) {
    throw new Error('Search access events require query.');
  }
  if (event.orderedHits !== undefined && !Array.isArray(event.orderedHits)) {
    throw new Error('Search access orderedHits must be an array.');
  }
  for (const [index, hit] of (event.orderedHits ?? []).entries()) {
    if (
      !recordValue(hit)
      || !validResourceType(hit.resourceType)
      || !nonBlank(hit.resourceId)
      || Object.keys(hit).some(
        (field) => !['contentHash', 'resourceId', 'resourceType', 'title'].includes(field),
      )
    ) {
      throw new Error(`Search access result ${index + 1} is invalid.`);
    }
  }
  return event;
};

const parseSessionOutcomeEvent = (event: AccessEventInput): AccessEventInput => {
  if (
    !nonBlank(event.sessionId)
    || !['success', 'failure', 'unknown'].includes(event.outcome ?? '')
    || !nonBlank(event.verifierId)
    || !validHash(event.evidenceHash ?? '')
    || event.resourceType !== undefined
    || event.resourceId !== undefined
    || event.contentHash !== undefined
  ) {
    throw new Error(
      'Session-outcome events require sessionId, outcome, verifierId, and evidenceHash, with no resource fields.',
    );
  }
  return event;
};

const parseUserFeedbackEvent = (event: AccessEventInput): AccessEventInput => {
  if (
    !nonBlank(event.sessionId)
    || !['helpful', 'harmful'].includes(event.feedback ?? '')
    || !validResourceType(event.resourceType)
    || !nonBlank(event.resourceId)
    || !validHash(event.contentHash ?? '')
  ) {
    throw new Error(
      'User-feedback events require sessionId, feedback, resource identity, and exact contentHash.',
    );
  }
  return event;
};

export const recordAdmissionJudgment = async (
  kbRoot: string,
  judgment: AdmissionJudgmentInput,
): Promise<void> => {
  if (!validHash(judgment.contentHash) || !validHash(judgment.matrixFingerprint)) {
    throw new Error('Admission receipt requires SHA-256 content and matrix fingerprints.');
  }
  const database = await openDatabase(kbRoot);
  try {
    database
      .query(`
      INSERT INTO admission_judgments (
        judgment_id, occurred_at, concept_path, content_hash, matrix_fingerprint, verdict, checks_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
      .run(
        randomUUID(),
        new Date().toISOString(),
        judgment.path,
        judgment.contentHash,
        judgment.matrixFingerprint,
        judgment.verdict,
        JSON.stringify(judgment.results),
      );
  } finally {
    database.close();
  }
};

const validateCommonEventFields = (event: AccessEventInput): void => {
  if (
    event.sessionId !== undefined
    && (!nonBlank(event.sessionId) || event.sessionId.length > 200)
  ) {
    throw new Error('Access event sessionId must be a nonblank identifier up to 200 characters.');
  }
  if (event.occurredAt !== undefined && !nonBlank(event.occurredAt)) {
    throw new Error('Access event occurredAt must be a date string.');
  }
};

export const parseAccessEvent = (value: unknown): AccessEventInput => {
  const event = parseEventObject(value);
  validateCommonEventFields(event);
  if (event.eventType === 'search') {
    return parseSearchEvent(event);
  }
  if (event.eventType === 'session-outcome') {
    return parseSessionOutcomeEvent(event);
  }
  if (event.eventType === 'user-feedback') {
    return parseUserFeedbackEvent(event);
  }
  if (event.eventType === 'ablation') {
    return parseAblationEvent(event);
  }
  return parseResourceEvent(event);
};

export const knowledgeAdmissionMatrix: readonly MatrixCase[] = [
  {
    assertions: [{ expected: 'kb.admission.metadata-valid', kind: 'delegated-gate' }],
    failureMode: 'Malformed or incomplete OKF metadata is admitted.',
    id: 'kb-admission-metadata',
    independentVerifier: 'source-structure',
    repairBoundary: 'Repair only OKF metadata fields and types.',
    scenario: 'A new or updated OKF concept has valid required metadata.',
    visibility: 'candidate',
  },
  {
    assertions: [{ expected: 'kb.admission.body-present', kind: 'delegated-gate' }],
    failureMode: 'An empty or placeholder-only concept body is admitted.',
    id: 'kb-admission-body',
    independentVerifier: 'source-structure',
    repairBoundary: 'Repair the concept body without adding unsupported claims.',
    scenario: 'A candidate includes reusable body content.',
    visibility: 'candidate',
  },
  {
    assertions: [{ expected: 'kb.admission.evidence-present', kind: 'delegated-gate' }],
    failureMode: 'A concept with no provenance evidence is admitted.',
    id: 'kb-admission-evidence',
    independentVerifier: 'source-structure',
    repairBoundary: 'Add source and verification evidence; do not infer evidence.',
    scenario: 'A candidate records where its knowledge came from and verification status.',
    visibility: 'candidate',
  },
  {
    assertions: [{ expected: 'kb.admission.discoverable', kind: 'delegated-gate' }],
    failureMode: 'The metadata cannot be deterministically connected to the body.',
    id: 'kb-admission-discoverability',
    independentVerifier: 'matrix-shape',
    repairBoundary: 'Clarify the title or description using terms already supported by the body.',
    scenario: 'At least one meaningful title or description term appears in the body.',
    visibility: 'candidate',
  },
];

const qualityResult = (name: string, ok: boolean, detail: string): CheckResult => ({
  detail,
  name,
  status: ok ? 'passed' : 'failed',
});

const tokenSet = (value: string): Set<string> =>
  new Set(value.toLocaleLowerCase('en-US').match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) ?? []);

export const judgeKnowledgeAdmission = (
  input: KnowledgeAdmissionInput,
  metadataValidator: (metadata: Readonly<Record<string, unknown>>) => void,
): KnowledgeAdmissionReceipt => {
  let metadataValid = true;
  try {
    metadataValidator(input.metadata);
  } catch {
    metadataValid = false;
  }
  const body = input.body.trim();
  const bodyPresent = body.length >= 8 && !/^(?:todo|tbd|lorem ipsum)[.!\s]*$/iu.test(body);
  const evidencePresent = input.evidence.trim().length > 0;
  const searchable = tokenSet(
    `${String(input.metadata.title ?? '')} ${String(input.metadata.description ?? '')}`,
  );
  const bodyTokens = tokenSet(body);
  const overlap = [...searchable].some((token) => bodyTokens.has(token));
  const checks: Readonly<Record<string, CheckResult>> = {
    'kb.admission.body-present': qualityResult(
      'kb.admission.body-present',
      bodyPresent,
      bodyPresent
        ? 'The body contains non-placeholder content.'
        : 'The body is empty or placeholder-only.',
    ),
    'kb.admission.discoverable': qualityResult(
      'kb.admission.discoverable',
      overlap,
      overlap
        ? 'Title or description shares a meaningful term with the body.'
        : 'No meaningful title or description term appears in the body.',
    ),
    'kb.admission.evidence-present': qualityResult(
      'kb.admission.evidence-present',
      evidencePresent,
      evidencePresent ? 'Source evidence is present.' : 'Source evidence is missing.',
    ),
    'kb.admission.metadata-valid': qualityResult(
      'kb.admission.metadata-valid',
      metadataValid,
      metadataValid ? 'Required OKF metadata is valid.' : 'Required OKF metadata is invalid.',
    ),
  };
  const matrixEvidence: MatrixEvidence = {
    delegatedChecks: checks,
    ownedFiles: new Set(),
    text: input.renderedContent,
  };
  const results = evaluateMatrix(knowledgeAdmissionMatrix, matrixEvidence);
  const passed = results.filter((result) => result.status === 'passed').length;
  const admitted = passed === results.length;
  return {
    admitted,
    contentHash: sha256(input.renderedContent),
    matrixFingerprint: matrixFingerprintFor(knowledgeAdmissionMatrix),
    results,
    score: { passed, total: results.length },
    verdict: admitted ? 'admitted' : 'rejected',
  };
};

const usefulnessMatrix: readonly MatrixCase[] = [
  {
    assertions: [{ expected: 'kb.usefulness.evidence-logged', kind: 'delegated-gate' }],
    failureMode: 'A usefulness result is computed without captured source events.',
    id: 'kb-usefulness-evidence',
    independentVerifier: 'source-structure',
    repairBoundary: 'Record missing harness events; do not infer missing usage.',
    scenario: 'A session judgment is tied to captured access and outcome events.',
    visibility: 'candidate',
  },
  {
    assertions: [{ expected: 'kb.usefulness.no-causal-overclaim', kind: 'delegated-gate' }],
    failureMode: 'Exposure or success alone is represented as proven usefulness.',
    id: 'kb-usefulness-claim-boundary',
    independentVerifier: 'matrix-shape',
    repairBoundary: 'Use the strongest label supported by exact event evidence.',
    scenario:
      'The judgment distinguishes exposure, application, outcome association, and explicit feedback.',
    visibility: 'candidate',
  },
  {
    assertions: [{ expected: 'kb.usefulness.exposure-is-not-positive', kind: 'delegated-gate' }],
    failureMode: 'Search, read, injection, or skill exposure is counted as useful content.',
    id: 'kb-usefulness-exposure-boundary',
    independentVerifier: 'source-structure',
    repairBoundary:
      'Preserve an exposure-only verdict unless feedback, application, or ablation evidence exists.',
    scenario: 'A resource is visible or injected but has no explicit usefulness evidence.',
    visibility: 'candidate',
  },
];

const insertUsefulnessJudgments = (
  database: Database,
  sessionId: string,
  eventCount: number,
  resources: readonly ResourceUsefulnessJudgment[],
  matrixResults: readonly CheckResult[],
  matrixFingerprint: string,
): void => {
  const now = new Date().toISOString();
  const insertJudgment = database.query(`
      INSERT INTO usefulness_judgments (
        judgment_id, occurred_at, session_id, resource_type, resource_id, content_hash,
        matrix_fingerprint, verdict, evidence_json, event_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  database.transaction(() => {
    if (resources.length === 0) {
      insertJudgment.run(
        randomUUID(),
        now,
        sessionId,
        null,
        null,
        null,
        matrixFingerprint,
        'unknown',
        JSON.stringify(matrixResults),
        eventCount,
      );
      return;
    }
    for (const resource of resources) {
      insertJudgment.run(
        randomUUID(),
        now,
        sessionId,
        resource.resourceType,
        resource.resourceId,
        resource.contentHash,
        matrixFingerprint,
        resource.verdict,
        JSON.stringify({ evidence: resource.evidence, matrixResults }),
        eventCount,
      );
    }
  })();
};

const judgmentFor = (
  events: readonly StoredEvent[],
  hits: readonly StoredSearchHit[],
  sessionOutcome: StoredEvent | undefined,
): ResourceUsefulnessJudgment => {
  const hit = hits[0];
  const resourceType =
    events.find((event) => event.resource_type)?.resource_type ?? hit?.resource_type ?? 'other';
  const resourceId =
    events.find((event) => event.resource_id)?.resource_id ?? hit?.resource_id ?? '';
  const contentHash =
    events.find((event) => event.content_hash)?.content_hash ?? hit?.content_hash ?? null;
  const signals = new Set<string>(events.map((event) => event.event_type));
  if (hits.length > 0) {
    signals.add('search-result');
  }
  const hasApplication = events.some((event) => event.event_type === 'application');
  const hasSuccess = sessionOutcome?.outcome === 'success';
  const verdicts: readonly [boolean, UsefulnessVerdict][] = [
    [
      events.some((event) => event.event_type === 'user-feedback' && event.feedback === 'helpful'),
      'confirmed-helpful',
    ],
    [
      events.some((event) => event.event_type === 'user-feedback' && event.feedback === 'harmful'),
      'confirmed-harmful',
    ],
    [
      events.some((event) => event.event_type === 'ablation' && event.ablation_delta === 'uplift'),
      'ablation-uplift-observed',
    ],
    [
      events.some((event) => event.event_type === 'ablation' && event.ablation_delta === 'harm'),
      'ablation-harm-observed',
    ],
    [hasApplication && hasSuccess, 'outcome-associated'],
    [hasApplication, 'applied'],
    [signals.has('injection'), 'injected-unverified'],
    [signals.has('skill-invoked'), 'skill-invoked-unverified'],
    [signals.has('skill-loaded'), 'skill-loaded-not-invoked'],
    [signals.has('skill-discovered'), 'skill-discovered-not-loaded'],
    [signals.has('read'), 'read-not-injected'],
    [Boolean(hit), 'retrieved-not-read'],
  ];
  const verdict = verdicts.find(([condition]) => condition)?.[1] ?? 'unknown';
  const evidence: UsefulnessEvidence[] = [
    ...events.map((event) => ({
      contentHash: event.content_hash,
      eventId: event.event_id,
      eventType: event.event_type,
      occurredAt: event.occurred_at,
    })),
    ...hits.map((searchHit) => ({
      contentHash: searchHit.content_hash,
      eventId: searchHit.event_id,
      eventType: 'search' as const,
      occurredAt: searchHit.occurred_at,
      rank: searchHit.rank,
    })),
    ...(hasApplication && hasSuccess && sessionOutcome
      ? [
          {
            contentHash: sessionOutcome.content_hash,
            eventId: sessionOutcome.event_id,
            eventType: sessionOutcome.event_type,
            occurredAt: sessionOutcome.occurred_at,
          },
        ]
      : []),
  ];

  return {
    contentHash,
    evidence: evidence.sort(
      (left, right) =>
        left.occurredAt.localeCompare(right.occurredAt)
        || left.eventId.localeCompare(right.eventId)
        || (left.rank ?? 0) - (right.rank ?? 0),
    ),
    resourceId,
    resourceType,
    verdict,
  };
};

export const queryHashFor = (query: string): string =>
  sha256(redactQuery(query).toLocaleLowerCase('en-US'));

export const reportSessionAccess = async (
  kbRoot: string,
  sessionId: string,
): Promise<readonly SessionAccessReportEvent[]> => {
  if (!nonBlank(sessionId) || sessionId.length > 200) {
    throw new Error('Access report requires a session ID up to 200 characters.');
  }
  const database = await openDatabase(kbRoot);
  try {
    const rows = database
      .query(`
      SELECT event_id, occurred_at, event_type, session_id, query_text,
             resource_type, resource_id, content_hash, token_count, tokenizer, outcome,
             feedback, ablation_delta, verifier_id, evidence_hash, study_id, criteria_hash
      FROM access_events
      WHERE session_id = ?
      ORDER BY occurred_at, rowid
    `)
      .all(sessionId.trim()) as readonly {
      readonly ablation_delta: 'uplift' | 'harm' | 'no-difference' | null;
      readonly content_hash: string | null;
      readonly criteria_hash: string | null;
      readonly evidence_hash: string | null;
      readonly event_id: string;
      readonly event_type: AccessEventType;
      readonly occurred_at: string;
      readonly feedback: 'helpful' | 'harmful' | null;
      readonly outcome: string | null;
      readonly query_text: string | null;
      readonly resource_id: string | null;
      readonly resource_type: KnowledgeResourceType | null;
      readonly session_id: string;
      readonly study_id: string | null;
      readonly token_count: number | null;
      readonly tokenizer: string | null;
      readonly verifier_id: string | null;
    }[];
    const hits = database
      .query(`
      SELECT h.event_id, e.occurred_at, h.rank, h.resource_type, h.resource_id, h.content_hash, h.title
      FROM search_hits h
      JOIN access_events e ON e.event_id = h.event_id
      WHERE e.session_id = ? AND e.event_type = 'search'
      ORDER BY e.occurred_at, e.rowid, h.rank
    `)
      .all(sessionId.trim()) as readonly StoredSearchHit[];
    const hitsByEvent = new Map<string, SearchAccessHit[]>();
    for (const hit of hits) {
      hitsByEvent.set(hit.event_id, [
        ...(hitsByEvent.get(hit.event_id) ?? []),
        {
          ...(hit.content_hash ? { contentHash: hit.content_hash } : {}),
          resourceId: hit.resource_id,
          resourceType: hit.resource_type,
          ...(hit.title ? { title: hit.title } : {}),
        },
      ]);
    }
    return rows.map((row) => ({
      ablationDelta: row.ablation_delta,
      contentHash: row.content_hash,
      criteriaHash: row.criteria_hash,
      eventId: row.event_id,
      eventType: row.event_type,
      evidenceHash: row.evidence_hash,
      feedback: row.feedback,
      occurredAt: row.occurred_at,
      orderedHits: hitsByEvent.get(row.event_id) ?? [],
      outcome: row.outcome,
      query: row.query_text,
      resourceId: row.resource_id,
      resourceType: row.resource_type,
      sessionId: row.session_id,
      studyId: row.study_id,
      tokenCount: row.token_count,
      tokenizer: row.tokenizer,
      verifierId: row.verifier_id,
    }));
  } finally {
    database.close();
  }
};

const resourceKeyFor = (
  resourceType: KnowledgeResourceType,
  resourceId: string,
  contentHash: string | null,
): string => `${resourceType}\u0000${resourceId}\u0000${contentHash ?? ''}`;

const groupEventsByResource = (events: readonly StoredEvent[]): Map<string, StoredEvent[]> => {
  const groups = new Map<string, StoredEvent[]>();
  for (const event of events) {
    if (!event.resource_type || !event.resource_id) {
      continue;
    }
    const key = resourceKeyFor(event.resource_type, event.resource_id, event.content_hash);
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return groups;
};

const groupHitsByResource = (hits: readonly StoredSearchHit[]): Map<string, StoredSearchHit[]> => {
  const groups = new Map<string, StoredSearchHit[]>();
  for (const hit of hits) {
    const key = resourceKeyFor(hit.resource_type, hit.resource_id, hit.content_hash);
    const group = groups.get(key) ?? [];
    group.push(hit);
    groups.set(key, group);
  }
  return groups;
};

const resourceJudgmentsFor = (
  events: readonly StoredEvent[],
  hits: readonly StoredSearchHit[],
): ResourceUsefulnessJudgment[] => {
  const eventGroups = groupEventsByResource(events);
  const hitGroups = groupHitsByResource(hits);
  const outcomes = events.filter((event) => event.event_type === 'session-outcome');
  const sessionOutcome = outcomes.length === 1 ? outcomes[0] : undefined;
  const keys = new Set([...eventGroups.keys(), ...hitGroups.keys()]);
  return [...keys]
    .sort((left, right) => left.localeCompare(right, 'en'))
    .map((key) =>
      judgmentFor(eventGroups.get(key) ?? [], hitGroups.get(key) ?? [], sessionOutcome),
    );
};

const usefulnessMatrixResults = (
  events: readonly StoredEvent[],
  resources: readonly ResourceUsefulnessJudgment[],
): CheckResult[] => {
  const positiveVerdicts = new Set<UsefulnessVerdict>([
    'confirmed-helpful',
    'confirmed-harmful',
    'ablation-uplift-observed',
    'ablation-harm-observed',
    'applied',
    'outcome-associated',
  ]);
  const exposureOnlyIsNonPositive = resources.every((resource) => {
    const hasSupport = resource.evidence.some((event) =>
      ['application', 'ablation', 'user-feedback'].includes(event.eventType),
    );
    return hasSupport || !positiveVerdicts.has(resource.verdict);
  });
  const noCausalOverclaim = resources.every(
    (resource) => !/\b(?:causal|caused|causes|proven)\b/iu.test(resource.verdict),
  );
  const matrixChecks: Readonly<Record<string, CheckResult>> = {
    'kb.usefulness.evidence-logged': qualityResult(
      'kb.usefulness.evidence-logged',
      events.length > 0,
      events.length > 0
        ? `${events.length} captured session events.`
        : 'No captured events for this session.',
    ),
    'kb.usefulness.exposure-is-not-positive': qualityResult(
      'kb.usefulness.exposure-is-not-positive',
      exposureOnlyIsNonPositive,
      `Exposure-only evidence ${exposureOnlyIsNonPositive ? 'is not' : 'was'} labeled useful.`,
    ),
    'kb.usefulness.no-causal-overclaim': qualityResult(
      'kb.usefulness.no-causal-overclaim',
      noCausalOverclaim,
      `Usefulness verdicts ${noCausalOverclaim ? 'do not claim causation.' : 'make a causal claim.'}`,
    ),
  };
  const evidence: MatrixEvidence = {
    delegatedChecks: matrixChecks,
    ownedFiles: new Set(),
    text: JSON.stringify({ resources }),
  };
  return evaluateMatrix(usefulnessMatrix, evidence);
};

export const judgeSessionUsefulness = async (
  kbRoot: string,
  sessionId: string,
): Promise<SessionUsefulnessReceipt> => {
  if (!nonBlank(sessionId) || sessionId.length > 200) {
    throw new Error('Usefulness judgment requires a session ID up to 200 characters.');
  }
  const normalizedSessionId = sessionId.trim();
  const database = await openDatabase(kbRoot);
  try {
    const events = database
      .query(`
      SELECT event_id, occurred_at, event_type, session_id, resource_type, resource_id, content_hash,
             outcome, feedback, ablation_delta
      FROM access_events
      WHERE session_id = ?
      ORDER BY occurred_at, rowid
    `)
      .all(normalizedSessionId) as StoredEvent[];
    const hits = database
      .query(`
      SELECT h.event_id, e.occurred_at, h.rank, h.resource_type, h.resource_id, h.content_hash, h.title
      FROM search_hits h
      JOIN access_events e ON e.event_id = h.event_id
      WHERE e.session_id = ?
      ORDER BY e.occurred_at, e.rowid, h.rank
    `)
      .all(normalizedSessionId) as StoredSearchHit[];
    const resources = resourceJudgmentsFor(events, hits);
    const matrixResults = usefulnessMatrixResults(events, resources);
    const matrixFingerprint = matrixFingerprintFor(usefulnessMatrix);
    insertUsefulnessJudgments(
      database,
      normalizedSessionId,
      events.length,
      resources,
      matrixResults,
      matrixFingerprint,
    );
    return {
      eventCount: events.length,
      matrixFingerprint,
      resources,
      sessionId: normalizedSessionId,
    };
  } finally {
    database.close();
  }
};

export const accessLedgerPathFor = databasePathFor;
