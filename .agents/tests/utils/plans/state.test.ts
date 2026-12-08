import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import type { FileSystem } from '../../../utils/filesystem.js';

mock.module('node:crypto', () => realCrypto);

const { buildDeltaRecord } = await import('../../../scripts/plans/aidx-delta.js');
const {
  buildObservations,
  readState,
  recordAttempt,
  recordCap,
  recordCheckpoint,
  recordDeviation,
  recordReceipt,
  seedFromPlan,
  statePathFor,
  writeState,
} = await import('../../../utils/plans/state.js');

const PLAN_PATH = '/root/.agents/plans/idx/demo.md';
const STEP = (id: string, mark: string, tail = ''): string =>
  `- [${mark}] ${id} | a.ts | edit | need | none | run git status | exit 0 | red | R-1 | none${tail}`;
const PLAN = [
  '---',
  'status: "pending"',
  '---',
  '## 3. CHRONOLOGICAL WORKFLOW',
  '### Phase 1',
  STEP('S1', 'x'),
  STEP('S2', '-', ' | Skipped: not needed'),
  STEP('S3', ' '),
  '## 4. TOOLS',
  '| PD-1 | trigger | response | budget |',
].join('\n');

const createFileSystem = (initial: Readonly<Record<string, string>> = {}) => {
  const files = new Map(Object.entries(initial));
  const fileSystem: FileSystem = {
    exists: mock(async (path: string) => files.has(path)),
    mkdir: mock(async () => undefined),
    readFile: mock(async (path: string) => files.get(path) ?? ''),
    rm: mock(async () => undefined),
    writeFile: mock(async (path: string, content: string) => {
      files.set(path, content);
    }),
  };
  return { fileSystem, files };
};

describe('statePathFor', () => {
  test('replaces the markdown extension with .state.json', () => {
    expect(statePathFor(PLAN_PATH)).toBe('/root/.agents/plans/idx/demo.state.json');
  });
});

describe('seedFromPlan', () => {
  test('pins the body hash and seeds a legacy receipt for each checked or skipped step', () => {
    const state = seedFromPlan(PLAN);
    expect(state.bodyHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(Object.keys(state.receipts)).toEqual(['S1', 'S2']);
    expect(state.receipts.S1).toMatchObject({ attempts: 0, kind: 'legacy' });
    expect(state).toMatchObject({
      attempts: {},
      caps: [],
      checkpoints: [],
      deviations: [],
      schemaVersion: 1,
    });
  });

  test('keeps the hash equal after a checkbox flip', () => {
    expect(seedFromPlan(PLAN.replace(STEP('S3', ' '), STEP('S3', 'x'))).bodyHash).toBe(
      seedFromPlan(PLAN).bodyHash,
    );
  });
});

describe('record functions', () => {
  const base = seedFromPlan(PLAN);

  test('recordReceipt adds one receipt without touching the input', () => {
    const next = recordReceipt(base, 'S3', {
      attempts: 1,
      evidence: 'exit 0',
      kind: 'run',
      outputHash: 'h',
    });
    expect(next.receipts.S3).toEqual({
      attempts: 1,
      evidence: 'exit 0',
      kind: 'run',
      outputHash: 'h',
    });
    expect(base.receipts.S3).toBeUndefined();
  });

  test('recordAttempt counts per step', () => {
    const once = recordAttempt(base, 'S3');
    const twice = recordAttempt(once, 'S3');
    expect(twice.attempts).toEqual({ S3: 2 });
    expect(recordAttempt(twice, 'S4').attempts).toEqual({ S3: 2, S4: 1 });
  });

  test('recordCap adds a cap and replaces one with the same id', () => {
    const first = recordCap(base, 'reader', 10, 1);
    const second = recordCap(recordCap(first, 'other', 3, 0), 'reader', 10, 4);
    expect(second.caps).toEqual([
      { id: 'other', planned: 3, used: 0 },
      { id: 'reader', planned: 10, used: 4 },
    ]);
  });

  test('recordCheckpoint appends in order', () => {
    const next = recordCheckpoint(
      recordCheckpoint(base, { next: 'S3', phase: 'Phase 1', steps: ['S1'] }),
      { next: 'S5', phase: 'Phase 2', steps: ['S3'] },
    );
    expect(next.checkpoints.map((checkpoint) => checkpoint.phase)).toEqual(['Phase 1', 'Phase 2']);
  });

  test('recordDeviation stores a trimmed note with an optional register id', () => {
    const next = recordDeviation(
      recordDeviation(base, 'env-fact', '  no gpu  ', 'PD-1'),
      'contradiction',
      'two answers',
    );
    expect(next.deviations).toEqual([
      { class: 'env-fact', note: 'no gpu', registerId: 'PD-1' },
      { class: 'contradiction', note: 'two answers' },
    ]);
  });

  test('recordDeviation rejects an unknown class and a blank note', () => {
    expect(() => recordDeviation(base, 'whim', 'x')).toThrow('Deviation class must be one of');
    expect(() => recordDeviation(base, 'env-fact', '   ')).toThrow('non-empty note');
  });
});

describe('buildObservations', () => {
  test('round-trips into buildDeltaRecord', () => {
    const state = recordDeviation(
      recordDeviation(
        recordCap(seedFromPlan(PLAN), 'reader', 10, 2),
        'env-fact',
        'planned',
        'PD-1',
      ),
      'unplanned-step',
      'extra',
    );
    const observations = buildObservations(state);
    expect(observations.caps).toEqual([{ id: 'reader', planned: 10, used: 2 }]);
    const record = buildDeltaRecord(PLAN, 'demo.md', observations);
    expect(record).toMatchObject({
      steps: { completed: 1, planned: 3, skipped: 1 },
      unforeseen: 1,
    });
  });
});

describe('readState and writeState', () => {
  test('returns undefined when no sidecar exists', async () => {
    const { fileSystem } = createFileSystem();
    expect(await readState(fileSystem, PLAN_PATH)).toBeUndefined();
  });

  test('round-trips a state through the sidecar file', async () => {
    const { fileSystem, files } = createFileSystem();
    const state = recordCap(seedFromPlan(PLAN), 'reader', 10, 1);
    await writeState(fileSystem, PLAN_PATH, state);
    expect(files.get('/root/.agents/plans/idx/demo.state.json')?.endsWith('\n')).toBe(true);
    expect(await readState(fileSystem, PLAN_PATH)).toEqual(state);
  });

  test.each([
    ['not json', 'valid JSON'],
    ['[]', 'schemaVersion 1'],
    [JSON.stringify({ ...seedFromPlan(PLAN), schemaVersion: 2 }), 'schemaVersion 1'],
    [JSON.stringify({ ...seedFromPlan(PLAN), bodyHash: 'abc' }), 'schemaVersion 1'],
    [JSON.stringify({ ...seedFromPlan(PLAN), bodyHash: 7 }), 'schemaVersion 1'],
    [JSON.stringify({ ...seedFromPlan(PLAN), caps: {} }), 'schemaVersion 1'],
    [JSON.stringify({ ...seedFromPlan(PLAN), receipts: [] }), 'schemaVersion 1'],
  ])('rejects the malformed sidecar %p', async (content, reason) => {
    const { fileSystem } = createFileSystem({ '/root/.agents/plans/idx/demo.state.json': content });
    await expect(readState(fileSystem, PLAN_PATH)).rejects.toThrow(reason);
  });
});
