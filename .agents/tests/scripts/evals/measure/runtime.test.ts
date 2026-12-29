import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LaneDependencies } from '../../../../scripts/evals/lane.js';
import {
  defaultMeasureDependencies,
  type LaneIo,
  laneFor,
  rowsForSkills,
  systemLaneIo,
} from '../../../../scripts/evals/measure/runtime.js';
import { MODEL_ID, MODEL_REVISION } from '../../../../scripts/evals/reader/index.js';
import { MODEL_CONFIG } from '../../../helper/model-config.js';

const SOURCE_ROOT = join(import.meta.dir, '..', '..', '..', '..');
const SKILL = 'biome-checker';
let root = '';
let cache = '';
beforeAll(async () => {
  const base = await mkdtemp(join(tmpdir(), 'measure-runtime-'));
  root = join(base, 'agents');
  cache = join(base, 'cache');
  for (const relative of [`skills/${SKILL}`, `corpus/skills/${SKILL}`]) {
    await mkdir(join(root, relative, '..'), { recursive: true });
    await cp(join(SOURCE_ROOT, relative), join(root, relative), { recursive: true });
  }
  // A generated evolve- package has no corpus of its own; every scan must skip it.
  await mkdir(join(root, 'skills/evolve-generated'), { recursive: true });
  const snapshot = join(
    cache,
    'hub',
    `models--${MODEL_ID.replace('/', '--')}`,
    'snapshots',
    MODEL_REVISION,
  );
  await mkdir(snapshot, { recursive: true });
  await writeFile(join(snapshot, 'config.json'), MODEL_CONFIG);
  await writeFile(join(snapshot, 'model.safetensors'), 'x'.repeat(100));
});
afterAll(async () => {
  await rm(join(root, '..'), { force: true, recursive: true });
});
const spawned: { args: readonly string[]; cwd: string }[] = [];
const fakeIo = (): LaneIo => ({
  availableBytes: () => 10_000_000_000,
  instanceBytes: async () => 1_000_000_000,
  snapshot: async () => ({ kvPerToken: 6144, weightsBytes: 100 }),
  spawnPromptfoo: async (args, cwd) => {
    spawned.push({ args, cwd });
    return 0;
  },
});
const resultsFile =
  async (
    rows: unknown[],
  ): Promise<(configPath: string) => Promise<{ exitCode: number; resultsPath: string }>> =>
  async (configPath) => {
    const resultsPath = configPath.replace(/\.json$/u, '.results.json');
    await writeFile(resultsPath, JSON.stringify({ results: { results: rows } }));
    return { exitCode: 0, resultsPath };
  };
const laneWith = async (rows: unknown[]): Promise<LaneDependencies> => ({
  ...(await laneFor(root, fakeIo(), 8192)),
  dispatch: async ({ body, socketPath }) => ({ hostFailed: false, value: await body(socketPath) }),
  runPromptfoo: await resultsFile(rows),
});
test('rowsForSkills builds one config, runs it on one host and returns the rows', async () => {
  const rows = [
    {
      response: { output: 'biome-checker' },
      success: true,
      testCase: { description: `trigger/${SKILL}/train-01` },
    },
  ];
  const result = await rowsForSkills({
    agentsRoot: root,
    lane: await laneWith(rows),
    skills: [SKILL],
  });
  expect(result).toEqual(rows);
});
test.each([
  ['a provider error', { error: 'host closed', success: false }, 'host closed'],
  ['a response error', { response: { error: 'too-long' }, success: false }, 'too-long'],
  ['an empty reply', { response: { output: '  ' }, success: false }, 'the reply was empty'],
  ['a missing reply', { success: false }, 'the reply was empty'],
])('rowsForSkills refuses to score %s as a failed probe', async (_name, extra, reason) => {
  const answered = {
    response: { output: 'biome-checker' },
    success: true,
    testCase: { description: `trigger/${SKILL}/train-01` },
  };
  const missing = { ...extra, testCase: { description: `trigger/${SKILL}/train-02` } };
  const failure = await rowsForSkills({
    agentsRoot: root,
    lane: await laneWith([answered, missing]),
    skills: [SKILL],
  }).catch((error: unknown) => error);
  expect(failure).toEqual(
    new Error(
      `The reader gave no answer to 1 of 2 probes, so nothing was measured. First: trigger/${SKILL}/train-02: ${reason}`,
    ),
  );
});
test('laneFor sizes the instances and builds the promptfoo command', async () => {
  const lane = await laneFor(root, fakeIo(), 8192);
  expect(await lane.instances()).toBeGreaterThanOrEqual(1);
  const directory = await lane.makeTempDir();
  const outcome = await lane.runPromptfoo(join(directory, 'config.json'));
  expect(outcome.resultsPath).toBe(join(directory, 'config.results.json'));
  expect(spawned.at(-1)?.args).toContain('--no-progress-bar');
  expect(spawned.at(-1)?.cwd).toBe(root);
  await rm(directory, { force: true, recursive: true });
});
test('the default dependencies list, read and write skill files', async () => {
  const dependencies = defaultMeasureDependencies(root, fakeIo(), async () => laneWith([]));
  expect(await dependencies.listSkills()).toEqual([SKILL]);
  expect(await dependencies.readDocument(SKILL)).toContain('# Biome Checker');
  const signals = {
    comprehension: { passed: 1, total: 1 },
    tokens: 3,
    trigger: { passed: 1, total: 1 },
  };
  await dependencies.writeBaseline(SKILL, signals);
  expect(await dependencies.readBaseline(SKILL)).toEqual(signals);
  expect(await dependencies.readBaseline('missing')).toBeUndefined();
  await dependencies.writeReport('unit-test', 'line');
  const report = join(tmpdir(), 'agents-measure', 'unit-test.txt');
  expect(await readFile(report, 'utf8')).toBe('line\n');
  await rm(report, { force: true });
  await dependencies.writeSignals('unit-test', SKILL, signals);
  const written = join(tmpdir(), 'agents-measure', `unit-test-${SKILL}.json`);
  expect(JSON.parse(await readFile(written, 'utf8'))).toEqual(signals);
  await rm(written, { force: true });
  expect(await dependencies.rowsFor([SKILL], 'validation')).toEqual([]);
});
test('listSkills skips a generated evolve- package that has no corpus', async () => {
  const dependencies = defaultMeasureDependencies(root, fakeIo(), async () => laneWith([]));
  expect(await dependencies.listSkills()).toEqual([SKILL]);
});
test('the system lane io reads the pinned snapshot and the machine memory', async () => {
  const previous = process.env.HF_HOME;
  process.env.HF_HOME = cache;
  try {
    expect(await systemLaneIo.snapshot()).toEqual({ kvPerToken: 6144, weightsBytes: 100 });
    expect(await systemLaneIo.instanceBytes(8192)).toBe(100 + 8192 * 6144);
  } finally {
    process.env.HF_HOME = previous;
  }
  expect(systemLaneIo.availableBytes()).toBeGreaterThan(0);
});
test('the system lane io runs promptfoo as a child process', async () => {
  const spawn = spyOn(Bun, 'spawn').mockReturnValue({ exited: Promise.resolve(3) } as never);
  try {
    expect(await systemLaneIo.spawnPromptfoo(['promptfoo', 'eval'], '/cwd')).toBe(3);
    expect(spawn).toHaveBeenCalledWith(['promptfoo', 'eval'], {
      cwd: '/cwd',
      env: expect.objectContaining({ PROMPTFOO_DISABLE_TELEMETRY: '1' }),
      stderr: expect.anything(),
      stdout: expect.anything(),
    });
  } finally {
    spawn.mockRestore();
  }
});
test('an instruction document measures with its own probes and baseline, no skill folder', async () => {
  const folder = join(root, 'corpus', 'comprehension');
  await mkdir(folder, { recursive: true });
  await writeFile(join(root, 'DOC.md'), '# Rules\nAnswer in one word.\n');
  await writeFile(
    join(folder, 'DOC.json'),
    JSON.stringify({
      queries: [
        { expected: 'A', id: 'validation-01', query: 'Q?\nA) one\nB) two', split: 'validation' },
        { expected: 'B', id: 'validation-02', query: 'Q2', retired: 'old', split: 'validation' },
      ],
      target: '../../DOC.md',
    }),
  );
  const dependencies = defaultMeasureDependencies(root, fakeIo(), async () => laneWith([]));
  expect(await dependencies.readDocument('DOC')).toContain('# Rules');
  expect(await dependencies.listSkills()).toEqual([SKILL, 'DOC'].sort());
  expect(await dependencies.rowsFor(['DOC'], 'validation')).toEqual([]);
  const signals = {
    comprehension: { passed: 1, total: 1 },
    tokens: 5,
    trigger: { passed: 0, total: 0 },
  };
  await dependencies.writeBaseline('DOC', signals);
  expect(await dependencies.readBaseline('DOC')).toEqual(signals);
  expect(await readFile(join(folder, 'baselines', 'DOC.json'), 'utf8')).toContain('"tokens": 5');
});
