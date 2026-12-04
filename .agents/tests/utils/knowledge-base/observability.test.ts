import * as realSqlite from 'bun:sqlite';
import { afterAll, afterEach, beforeEach, expect, mock, setSystemTime, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realFsPromises from 'node:fs/promises';
import * as realPath from 'node:path';
import type { CheckResult } from '../../../utils/contracts.js';
import type {
  KnowledgeResourceType,
  SearchAccessHit,
  UsefulnessVerdict,
} from '../../../utils/knowledge-base/observability.js';
import type { MatrixCase, MatrixEvidence } from '../../../utils/quality-engine/matrix.js';
import * as realMatrix from '../../../utils/quality-engine/matrix.js';

const fixedHash = 'a'.repeat(64);
const fixedTimestamp = '2026-12-03T12:00:00.000Z';
const fixedEpoch = Date.parse(fixedTimestamp);
const hashInputs: string[] = [];
const opened: { readonly options: unknown; readonly path: string }[] = [];
const schemas: string[] = [];
const runs: { readonly params: readonly unknown[]; readonly sql: string }[] = [];
const selects: { readonly params: readonly unknown[]; readonly sql: string }[] = [];
const closed: FakeDatabase[] = [];
const mkdirCalls: { readonly options: unknown; readonly path: string }[] = [];
let eventRows: LedgerEventRow[] = [];
let hitRows: LedgerHitRow[] = [];
let uuidCounter = 0;

interface LedgerEventRow {
  readonly ablation_delta: 'uplift' | 'harm' | 'no-difference' | null;
  readonly content_hash: string | null;
  readonly criteria_hash: string | null;
  readonly event_id: string;
  readonly event_type: string;
  readonly evidence_hash: string | null;
  readonly feedback: 'helpful' | 'harmful' | null;
  readonly occurred_at: string;
  readonly outcome: 'success' | 'failure' | 'unknown' | null;
  readonly query_text: string | null;
  readonly resource_id: string | null;
  readonly resource_type: 'knowledge' | 'skill' | 'other' | null;
  readonly session_id: string;
  readonly study_id: string | null;
  readonly token_count: number | null;
  readonly tokenizer: string | null;
  readonly verifier_id: string | null;
}

interface LedgerHitRow {
  readonly content_hash: string | null;
  readonly event_id: string;
  readonly occurred_at: string;
  readonly rank: number;
  readonly resource_id: string;
  readonly resource_type: 'knowledge' | 'skill' | 'other';
  readonly title: string | null;
}

const makeEventRow = (overrides: Partial<LedgerEventRow> = {}): LedgerEventRow => ({
  ablation_delta: null,
  content_hash: fixedHash,
  criteria_hash: null,
  event_id: 'event-1',
  event_type: 'read',
  evidence_hash: null,
  feedback: null,
  occurred_at: fixedTimestamp,
  outcome: null,
  query_text: null,
  resource_id: 'shared/team/concept.md',
  resource_type: 'knowledge',
  session_id: 'session-1',
  study_id: null,
  token_count: null,
  tokenizer: null,
  verifier_id: null,
  ...overrides,
});

const makeHitRow = (overrides: Partial<LedgerHitRow> = {}): LedgerHitRow => ({
  content_hash: fixedHash,
  event_id: 'search-1',
  occurred_at: fixedTimestamp,
  rank: 1,
  resource_id: 'shared/team/concept.md',
  resource_type: 'knowledge',
  title: 'Concept',
  ...overrides,
});

const createHash = mock((_algorithm: string) => ({
  digest(_encoding?: string) {
    return fixedHash;
  },
  update(value: string, _encoding?: string) {
    hashInputs.push(value);
    return this;
  },
}));
const randomUUID = mock(() => `event-${++uuidCounter}`);
const dirname = mock((path: string) => path.slice(0, path.lastIndexOf('/')));
const mkdir = mock(async (path: string, options: unknown) => {
  mkdirCalls.push({ options, path });
});
const evaluateMatrix = mock(
  (cases: readonly MatrixCase[], evidence: MatrixEvidence): CheckResult[] =>
    cases.flatMap((matrixCase) =>
      matrixCase.assertions.flatMap((assertion) => {
        const result = evidence.delegatedChecks[assertion.expected];
        return result === undefined ? [] : [result];
      }),
    ),
);
const matrixFingerprintFor = mock((_cases: readonly MatrixCase[]) => fixedHash);

const currentEventRows = (): LedgerEventRow[] => eventRows;
const currentHitRows = (): LedgerHitRow[] => hitRows;

class FakeDatabase {
  private readonly runLog = runs;
  private readonly schemaLog = schemas;
  private readonly selectLog = selects;

  constructor(path: string, options: unknown) {
    opened.push({ options, path });
  }

  close(): void {
    closed.push(this);
  }

  exec(sql: string): void {
    this.schemaLog.push(sql);
  }

  query(sql: string): {
    all: (...params: unknown[]) => unknown[];
    run: (...params: unknown[]) => void;
  } {
    return {
      all: (...params: unknown[]) => {
        this.selectLog.push({ params, sql });
        return sql.includes('FROM search_hits') ? currentHitRows() : currentEventRows();
      },
      run: (...params: unknown[]) => {
        this.runLog.push({ params, sql });
      },
    };
  }

  transaction<Result>(callback: () => Result): () => Result {
    return () => {
      const start = this.runLog.length;
      try {
        return callback();
      } catch (error) {
        this.runLog.splice(start);
        throw error;
      }
    };
  }
}

const databaseConstructor = mock(function databaseConstructor(
  path: string,
  options: unknown,
): FakeDatabase {
  return new FakeDatabase(path, options);
});

mock.module('node:crypto', () => ({ createHash, randomUUID }));
mock.module('node:fs/promises', () => ({ mkdir }));
mock.module('node:path', () => ({ dirname }));
mock.module('bun:sqlite', () => ({ Database: databaseConstructor }));
mock.module('/Users/rhuang/.agents/utils/quality-engine/matrix.ts', () => ({
  evaluateMatrix,
  matrixFingerprintFor,
}));

const observability = await import('../../../utils/knowledge-base/observability.js');

mock.module('node:crypto', () => realCrypto);
mock.module('node:fs/promises', () => realFsPromises);
mock.module('node:path', () => realPath);
mock.module('bun:sqlite', () => realSqlite);
mock.module('/Users/rhuang/.agents/utils/quality-engine/matrix.ts', () => realMatrix);

beforeEach(() => {
  setSystemTime(fixedEpoch);
  hashInputs.length = 0;
  opened.length = 0;
  schemas.length = 0;
  runs.length = 0;
  selects.length = 0;
  closed.length = 0;
  mkdirCalls.length = 0;
  eventRows = [];
  hitRows = [];
  uuidCounter = 0;
  createHash.mockClear();
  randomUUID.mockClear();
  dirname.mockClear();
  mkdir.mockClear();
  evaluateMatrix.mockClear();
  matrixFingerprintFor.mockClear();
  databaseConstructor.mockClear();
});

afterEach(() => {
  setSystemTime();
});

afterAll(() => {
  mock.restore();
  mock.module('node:crypto', () => realCrypto);
  mock.module('node:fs/promises', () => realFsPromises);
  mock.module('node:path', () => realPath);
  mock.module('bun:sqlite', () => realSqlite);
  mock.module('/Users/rhuang/.agents/utils/quality-engine/matrix.ts', () => realMatrix);
});

test('ledger path requires an absolute clean root and initializes the append-only schema', async () => {
  expect(observability.accessLedgerPathFor('/kb')).toBe('/kb/.knowledge-base/telemetry.sqlite');
  expect(observability.accessLedgerPathFor('/kb/')).toBe('/kb/.knowledge-base/telemetry.sqlite');
  expect(() => observability.accessLedgerPathFor('relative')).toThrow('absolute KB root');
  expect(() => observability.accessLedgerPathFor('/kb ')).toThrow('absolute KB root');

  await observability.recordAccessEvent('/kb', {
    contentHash: fixedHash,
    eventType: 'read',
    occurredAt: fixedTimestamp,
    resourceId: 'shared/team/concept.md',
    resourceType: 'knowledge',
  });

  expect(mkdirCalls).toEqual([{ options: { recursive: true }, path: '/kb/.knowledge-base' }]);
  expect(opened).toEqual([
    {
      options: { create: true, strict: true },
      path: '/kb/.knowledge-base/telemetry.sqlite',
    },
  ]);
  expect(schemas[0]).toContain('CREATE TABLE IF NOT EXISTS access_events');
  expect(schemas[0]).toContain('CREATE TRIGGER IF NOT EXISTS access_events_no_update');
  expect(schemas[0]).toContain('CREATE TRIGGER IF NOT EXISTS usefulness_judgments_no_delete');
  expect(closed).toHaveLength(1);
});

test('records non-search event defaults and closes on event validation failures', async () => {
  await observability.recordAccessEvent('/kb', {
    contentHash: fixedHash,
    eventType: 'read',
    occurredAt: fixedTimestamp,
    resourceId: 'shared/team/concept.md',
    resourceType: 'knowledge',
  });
  expect(runs[0]?.params).toEqual([
    'event-1',
    fixedTimestamp,
    'read',
    'unattributed',
    'knowledge',
    'shared/team/concept.md',
    fixedHash,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ]);

  await expect(
    observability.recordAccessEvent('/kb', {
      eventType: 'skill-discovered',
      resourceId: 'knowledge-base',
      resourceType: 'skill',
    }),
  ).rejects.toThrow('skill-discovered access events require a session ID');
  expect(runs).toHaveLength(1);
  expect(closed).toHaveLength(2);

  await expect(
    observability.recordAccessEvent('/kb', {
      contentHash: fixedHash,
      eventType: 'read',
      occurredAt: 'not-a-date',
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
    }),
  ).rejects.toThrow('ISO-compatible date');
  await expect(
    observability.recordAccessEvent('/kb', {
      contentHash: fixedHash,
      eventType: 'read',
      occurredAt: fixedTimestamp,
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
      tokenCount: 2,
    }),
  ).rejects.toThrow('tokenizer is required');
  await expect(
    observability.recordAccessEvent('/kb', {
      contentHash: fixedHash,
      eventType: 'read',
      occurredAt: fixedTimestamp,
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
      tokenCount: -1,
      tokenizer: 'test',
    }),
  ).rejects.toThrow('nonnegative integer');
  expect(closed).toHaveLength(5);
});

test('records redacted searches with stable ranks, hashes, and bounded titles', async () => {
  const eventId = await observability.recordSearchAccess('/kb', {
    orderedHits: [
      {
        contentHash: fixedHash,
        resourceId: 'shared/team/concept.md',
        resourceType: 'knowledge',
        title: 'T'.repeat(520),
      },
    ],
    query: 'Bearer secret api_key=private',
    sessionId: ' session-1 ',
  });

  expect(eventId).toBe('event-1');
  expect(runs).toHaveLength(2);
  expect(runs[0]?.params).toEqual([
    'event-1',
    fixedTimestamp,
    'session-1',
    'Bearer [REDACTED] api_key=[REDACTED]',
    fixedHash,
  ]);
  expect(hashInputs).toContain('bearer [redacted] api_key=[redacted]');
  expect(runs[1]?.params).toEqual([
    'event-1',
    1,
    'knowledge',
    'shared/team/concept.md',
    fixedHash,
    'T'.repeat(512),
  ]);
  expect(closed).toHaveLength(1);

  await observability.recordAccessEvent('/kb', {
    eventType: 'search',
    orderedHits: [],
    query: 'Decision',
  });
  expect(runs.at(-1)?.params).toEqual([
    'event-2',
    fixedTimestamp,
    'unattributed',
    'Decision',
    fixedHash,
  ]);
});

test('rejects malformed searches before persistence and rolls back bad hits', async () => {
  await expect(
    observability.recordSearchAccess('/kb', {
      orderedHits: [],
      query: '   ',
    }),
  ).rejects.toThrow('requires its query');
  await expect(
    observability.recordSearchAccess('/kb', {
      orderedHits: [],
      query: 'valid',
      sessionId: ' ',
    }),
  ).rejects.toThrow('nonblank identifier');
  await expect(
    observability.recordSearchAccess('/kb', {
      orderedHits: [],
      query: 'valid',
      sessionId: 's'.repeat(201),
    }),
  ).rejects.toThrow('nonblank identifier');
  expect(opened).toHaveLength(0);

  const invalidHits: readonly {
    readonly expected: string;
    readonly orderedHits: readonly SearchAccessHit[];
  }[] = [
    {
      expected: 'invalid resource type or ID',
      orderedHits: [{ resourceId: 'x', resourceType: 'bad' as KnowledgeResourceType }],
    },
    {
      expected: 'invalid resource type or ID',
      orderedHits: [{ resourceId: ' ', resourceType: 'knowledge' }],
    },
    {
      expected: 'invalid content hash',
      orderedHits: [{ contentHash: 'bad', resourceId: 'x', resourceType: 'knowledge' }],
    },
  ];
  for (const candidate of invalidHits) {
    await expect(
      observability.recordSearchAccess('/kb', {
        orderedHits: candidate.orderedHits,
        query: 'valid',
      }),
    ).rejects.toThrow(candidate.expected);
    expect(runs).toHaveLength(0);
    expect(closed).toHaveLength(opened.length);
  }
});

test('rejects malformed events and invalid common metadata', () => {
  expect(() => observability.parseAccessEvent(null)).toThrow('only documented telemetry fields');
  expect(() => observability.parseAccessEvent([])).toThrow('only documented telemetry fields');
  expect(() => observability.parseAccessEvent({ eventType: 'read', unknown: true })).toThrow(
    'only documented telemetry fields',
  );
  expect(() => observability.parseAccessEvent({ eventType: 'unknown' })).toThrow(
    'eventType must be one of',
  );
  expect(() => observability.parseAccessEvent({ eventType: 'read', sessionId: ' ' })).toThrow(
    'sessionId must be a nonblank identifier',
  );
  expect(() =>
    observability.parseAccessEvent({ eventType: 'read', sessionId: 's'.repeat(201) }),
  ).toThrow('sessionId must be a nonblank identifier');
  expect(() => observability.parseAccessEvent({ eventType: 'read', occurredAt: ' ' })).toThrow(
    'occurredAt must be a date string',
  );
});

test('validates search access query and ordered hits', () => {
  expect(() => observability.parseAccessEvent({ eventType: 'search', query: ' ' })).toThrow(
    'Search access events require query',
  );
  expect(() =>
    observability.parseAccessEvent({
      eventType: 'search',
      orderedHits: 'not-an-array',
      query: 'x',
    }),
  ).toThrow('orderedHits must be an array');
  expect(() =>
    observability.parseAccessEvent({
      eventType: 'search',
      orderedHits: [{ resourceId: 'x', resourceType: 'invalid' }],
      query: 'x',
    }),
  ).toThrow('Search access result 1 is invalid');
  expect(() =>
    observability.parseAccessEvent({
      eventType: 'search',
      orderedHits: [{ resourceId: 'x', resourceType: 'knowledge', unexpected: true }],
      query: 'x',
    }),
  ).toThrow('Search access result 1 is invalid');
  expect(
    observability.parseAccessEvent({
      eventType: 'search',
      orderedHits: [{ resourceId: 'x', resourceType: 'knowledge' }],
      query: 'x',
    }).eventType,
  ).toBe('search');
});

test('validates session outcome events without resource identity', () => {
  expect(() => observability.parseAccessEvent({ eventType: 'session-outcome' })).toThrow(
    'Session-outcome events require',
  );
  expect(() =>
    observability.parseAccessEvent({
      contentHash: fixedHash,
      eventType: 'session-outcome',
      evidenceHash: fixedHash,
      outcome: 'success',
      resourceId: 'forbidden',
      sessionId: 's',
      verifierId: 'verifier',
    }),
  ).toThrow('with no resource fields');
  expect(
    observability.parseAccessEvent({
      eventType: 'session-outcome',
      evidenceHash: fixedHash,
      outcome: 'unknown',
      sessionId: 's',
      verifierId: 'verifier',
    }).eventType,
  ).toBe('session-outcome');
});

test('validates feedback and ablation events against their evidence fields', () => {
  expect(() => observability.parseAccessEvent({ eventType: 'user-feedback' })).toThrow(
    'User-feedback events require',
  );
  expect(
    observability.parseAccessEvent({
      contentHash: fixedHash,
      eventType: 'user-feedback',
      feedback: 'helpful',
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
      sessionId: 's',
    }).eventType,
  ).toBe('user-feedback');
  expect(() => observability.parseAccessEvent({ eventType: 'ablation' })).toThrow(
    'Ablation events require',
  );
  expect(
    observability.parseAccessEvent({
      ablationDelta: 'no-difference',
      contentHash: fixedHash,
      criteriaHash: fixedHash,
      eventType: 'ablation',
      evidenceHash: fixedHash,
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
      sessionId: 's',
      studyId: 'study',
    }).eventType,
  ).toBe('ablation');
});

test('validates resource events and exact-session requirements', () => {
  expect(() => observability.parseAccessEvent({ eventType: 'read' })).toThrow(
    'events require resourceType and resourceId',
  );
  expect(() =>
    observability.parseAccessEvent({
      eventType: 'read',
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
    }),
  ).toThrow('require the exact contentHash');
  expect(() =>
    observability.parseAccessEvent({
      contentHash: fixedHash,
      eventType: 'skill-loaded',
      resourceId: 'knowledge-base',
      resourceType: 'knowledge',
    }),
  ).toThrow('must use resourceType=skill');
  expect(() =>
    observability.parseAccessEvent({
      contentHash: fixedHash,
      eventType: 'injection',
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
    }),
  ).toThrow('Injection events require a sessionId');
  expect(() =>
    observability.parseAccessEvent({
      contentHash: fixedHash,
      eventType: 'application',
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
    }),
  ).toThrow('Application events require a sessionId');
  expect(
    observability.parseAccessEvent({
      eventType: 'skill-discovered',
      resourceId: 'knowledge-base',
      resourceType: 'skill',
    }).eventType,
  ).toBe('skill-discovered');
  expect(
    observability.parseAccessEvent({
      contentHash: fixedHash,
      eventType: 'application',
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
      sessionId: 's',
    }).eventType,
  ).toBe('application');
});

test('admission uses the delegated matrix checks and records exact verdict inputs', async () => {
  const valid = observability.judgeKnowledgeAdmission(
    {
      body: 'Decision records retain the verified team workflow.',
      evidence: 'Observed in the repository and verified by a focused check.',
      metadata: { description: 'Decision workflow', title: 'Decision', type: 'note' },
      renderedContent: 'rendered decision content',
    },
    () => undefined,
  );
  expect(valid).toMatchObject({
    admitted: true,
    contentHash: fixedHash,
    matrixFingerprint: fixedHash,
    score: { passed: 4, total: 4 },
    verdict: 'admitted',
  });
  expect(
    evaluateMatrix.mock.calls[0]?.[1].delegatedChecks['kb.admission.discoverable'],
  ).toMatchObject({ status: 'passed' });
  expect(hashInputs).toContain('rendered decision content');

  const invalid = observability.judgeKnowledgeAdmission(
    {
      body: 'TODO',
      evidence: ' ',
      metadata: { description: 'Alpha entry', title: 'Alpha', type: 'note' },
      renderedContent: 'invalid rendered content',
    },
    () => {
      throw new Error('invalid metadata');
    },
  );
  expect(invalid).toMatchObject({
    admitted: false,
    score: { passed: 0, total: 4 },
    verdict: 'rejected',
  });
  expect(invalid.results.map((result) => result.status)).toEqual([
    'failed',
    'failed',
    'failed',
    'failed',
  ]);
});

test('records admission judgments only with valid fingerprints and closes the ledger', async () => {
  await observability.recordAdmissionJudgment('/kb', {
    contentHash: fixedHash,
    matrixFingerprint: fixedHash,
    path: 'shared/team/concept.md',
    results: [{ detail: 'ok', name: 'body', status: 'passed' }],
    verdict: 'admitted',
  });
  expect(runs[0]?.sql).toContain('INSERT INTO admission_judgments');
  expect(runs[0]?.params).toEqual([
    'event-1',
    fixedTimestamp,
    'shared/team/concept.md',
    fixedHash,
    fixedHash,
    'admitted',
    '[{"detail":"ok","name":"body","status":"passed"}]',
  ]);
  await expect(
    observability.recordAdmissionJudgment('/kb', {
      contentHash: 'bad',
      matrixFingerprint: fixedHash,
      path: 'shared/team/concept.md',
      results: [],
      verdict: 'rejected',
    }),
  ).rejects.toThrow('SHA-256');
  expect(closed).toHaveLength(1);
});

test('usefulness labels exposure, reads, skills, feedback, ablations, and application deterministically', async () => {
  const cases = [
    {
      events: [],
      expected: 'retrieved-not-read',
      hits: [makeHitRow()],
    },
    {
      events: [makeEventRow({ event_type: 'read' })],
      expected: 'read-not-injected',
      hits: [],
    },
    {
      events: [
        makeEventRow({ event_type: 'skill-discovered', resource_id: 'kb', resource_type: 'skill' }),
      ],
      expected: 'skill-discovered-not-loaded',
      hits: [],
    },
    {
      events: [
        makeEventRow({ event_type: 'skill-loaded', resource_id: 'kb', resource_type: 'skill' }),
      ],
      expected: 'skill-loaded-not-invoked',
      hits: [],
    },
    {
      events: [
        makeEventRow({ event_type: 'skill-invoked', resource_id: 'kb', resource_type: 'skill' }),
      ],
      expected: 'skill-invoked-unverified',
      hits: [],
    },
    {
      events: [makeEventRow({ event_type: 'injection' })],
      expected: 'injected-unverified',
      hits: [],
    },
    {
      events: [makeEventRow({ event_type: 'application' })],
      expected: 'applied',
      hits: [],
    },
    {
      events: [makeEventRow({ event_type: 'user-feedback', feedback: 'harmful' })],
      expected: 'confirmed-harmful',
      hits: [],
    },
    {
      events: [makeEventRow({ ablation_delta: 'uplift', event_type: 'ablation' })],
      expected: 'ablation-uplift-observed',
      hits: [],
    },
    {
      events: [makeEventRow({ ablation_delta: 'harm', event_type: 'ablation' })],
      expected: 'ablation-harm-observed',
      hits: [],
    },
    {
      events: [
        makeEventRow({ ablation_delta: 'harm', event_type: 'ablation' }),
        makeEventRow({ event_id: 'feedback', event_type: 'user-feedback', feedback: 'helpful' }),
      ],
      expected: 'confirmed-helpful',
      hits: [],
    },
  ] satisfies readonly {
    readonly expected: UsefulnessVerdict;
    readonly events: LedgerEventRow[];
    readonly hits: LedgerHitRow[];
  }[];

  for (const candidate of cases) {
    eventRows = candidate.events;
    hitRows = candidate.hits;
    const result = await observability.judgeSessionUsefulness('/kb', 'session-1');
    expect(result.resources[0]?.verdict).toBe(candidate.expected);
    expect(result.resources[0]?.evidence.length).toBe(
      candidate.events.length + candidate.hits.length,
    );
    expect(closed).toHaveLength(cases.indexOf(candidate) + 1);
  }
});

test('usefulness associates one successful outcome, ignores duplicate outcomes, and stores every resource', async () => {
  const application = makeEventRow({
    event_id: 'application',
    event_type: 'application',
    occurred_at: '2026-12-03T12:00:02.000Z',
  });
  const success = makeEventRow({
    content_hash: null,
    event_id: 'outcome-success',
    event_type: 'session-outcome',
    occurred_at: '2026-12-03T12:00:03.000Z',
    outcome: 'success',
    resource_id: null,
    resource_type: null,
  });
  eventRows = [application, success];
  const associated = await observability.judgeSessionUsefulness('/kb', ' session-1 ');
  expect(associated.resources[0]?.verdict).toBe('outcome-associated');
  expect(associated.resources[0]?.evidence.map((evidence) => evidence.eventId)).toEqual([
    'application',
    'outcome-success',
  ]);
  expect(associated.resources[0]?.evidence.map((evidence) => evidence.occurredAt)).toEqual([
    '2026-12-03T12:00:02.000Z',
    '2026-12-03T12:00:03.000Z',
  ]);

  eventRows = [
    application,
    success,
    { ...success, event_id: 'outcome-failure', outcome: 'failure' },
  ];
  const ambiguous = await observability.judgeSessionUsefulness('/kb', 'session-1');
  expect(ambiguous.resources[0]?.verdict).toBe('applied');
  expect(ambiguous.resources[0]?.evidence.map((evidence) => evidence.eventId)).toEqual([
    'application',
  ]);

  eventRows = [
    makeEventRow({ event_id: 'z', resource_id: 'z.md' }),
    makeEventRow({ event_id: 'a', resource_id: 'a.md' }),
  ];
  hitRows = [
    makeHitRow({ event_id: 'search', rank: 2, resource_id: 'a.md' }),
    makeHitRow({ event_id: 'search', rank: 1, resource_id: 'a.md' }),
  ];
  const multiple = await observability.judgeSessionUsefulness('/kb', 'session-1');
  expect(multiple.resources.map((resource) => resource.resourceId)).toEqual(['a.md', 'z.md']);
  expect(
    multiple.resources[0]?.evidence
      .filter((evidence) => evidence.rank !== undefined)
      .map((evidence) => evidence.rank),
  ).toEqual([1, 2]);
  expect(runs.slice(-2).map((call) => call.params[4])).toEqual(['a.md', 'z.md']);
});

test('stores an unknown usefulness row when the session has no resource evidence', async () => {
  eventRows = [
    makeEventRow({
      content_hash: null,
      event_type: 'session-outcome',
      outcome: 'unknown',
      resource_id: null,
      resource_type: null,
    }),
  ];
  const result = await observability.judgeSessionUsefulness('/kb', 'session-1');
  expect(result).toMatchObject({
    eventCount: 1,
    resources: [],
    sessionId: 'session-1',
  });
  expect(runs[0]?.params).toEqual([
    'event-1',
    fixedTimestamp,
    'session-1',
    null,
    null,
    null,
    fixedHash,
    'unknown',
    '[{"detail":"1 captured session events.","name":"kb.usefulness.evidence-logged","status":"passed"},{"detail":"Usefulness verdicts do not claim causation.","name":"kb.usefulness.no-causal-overclaim","status":"passed"},{"detail":"Exposure-only evidence is not labeled useful.","name":"kb.usefulness.exposure-is-not-positive","status":"passed"}]',
    1,
  ]);
});

test('uses the defensive resource type for a malformed stored search hit', async () => {
  eventRows = [];
  hitRows = [
    {
      ...makeHitRow({ resource_id: 'legacy-resource' }),
      resource_type: null,
    } as unknown as LedgerHitRow,
  ];

  const result = await observability.judgeSessionUsefulness('/kb', 'session-1');

  expect(result.resources).toMatchObject([
    {
      resourceId: 'legacy-resource',
      resourceType: 'other',
      verdict: 'retrieved-not-read',
    },
  ]);
});

test('rejects invalid usefulness and report session IDs before opening the database', async () => {
  await expect(observability.judgeSessionUsefulness('/kb', ' ')).rejects.toThrow(
    'requires a session ID',
  );
  await expect(observability.judgeSessionUsefulness('/kb', 's'.repeat(201))).rejects.toThrow(
    'requires a session ID',
  );
  await expect(observability.reportSessionAccess('/kb', ' ')).rejects.toThrow(
    'requires a session ID',
  );
  await expect(observability.reportSessionAccess('/kb', 's'.repeat(201))).rejects.toThrow(
    'requires a session ID',
  );
  expect(opened).toHaveLength(0);
});

test('reports ordered session events and only their associated ranked hits', async () => {
  eventRows = [
    makeEventRow({
      event_id: 'search-1',
      event_type: 'search',
      query_text: 'decision',
      resource_id: null,
      resource_type: null,
      token_count: 3,
      tokenizer: 'test',
    }),
    makeEventRow({
      event_id: 'read-1',
      event_type: 'read',
      query_text: null,
      resource_id: 'shared/team/concept.md',
      resource_type: 'knowledge',
    }),
  ];
  hitRows = [
    makeHitRow({ content_hash: null, event_id: 'search-1', rank: 1, title: null }),
    makeHitRow({ event_id: 'other-search', rank: 2 }),
  ];
  const report = await observability.reportSessionAccess('/kb', ' session-1 ');
  expect(report).toEqual([
    {
      ablationDelta: null,
      contentHash: fixedHash,
      criteriaHash: null,
      eventId: 'search-1',
      eventType: 'search',
      evidenceHash: null,
      feedback: null,
      occurredAt: fixedTimestamp,
      orderedHits: [
        {
          resourceId: 'shared/team/concept.md',
          resourceType: 'knowledge',
        },
      ],
      outcome: null,
      query: 'decision',
      resourceId: null,
      resourceType: null,
      sessionId: 'session-1',
      studyId: null,
      tokenCount: 3,
      tokenizer: 'test',
      verifierId: null,
    },
    {
      ablationDelta: null,
      contentHash: fixedHash,
      criteriaHash: null,
      eventId: 'read-1',
      eventType: 'read',
      evidenceHash: null,
      feedback: null,
      occurredAt: fixedTimestamp,
      orderedHits: [],
      outcome: null,
      query: null,
      resourceId: 'shared/team/concept.md',
      resourceType: 'knowledge',
      sessionId: 'session-1',
      studyId: null,
      tokenCount: null,
      tokenizer: null,
      verifierId: null,
    },
  ]);
  expect(selects.map((query) => query.params)).toEqual([['session-1'], ['session-1']]);
  expect(closed).toHaveLength(1);
});

test('hashes the redacted, case-folded query and exposes no alternate ledger path', () => {
  expect(observability.queryHashFor('API_KEY=secret Decision')).toBe(fixedHash);
  expect(hashInputs).toEqual(['api_key=[redacted] decision']);
  expect(observability.accessLedgerPathFor('/knowledge')).toBe(
    '/knowledge/.knowledge-base/telemetry.sqlite',
  );
});
