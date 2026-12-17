/**
 * The real wiring of `measure` and `verify`: one reader host, one promptfoo run for every named
 * skill, and the baseline and signal files under the agents root. The logic that totals rows lives
 * in `measure.ts`; this module only joins the lanes, the host and the files.
 */
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeFileSystem } from '../../../utils/filesystem.js';
import type { Signals } from '../check.js';
import { loadProbeSets } from '../comprehension.js';
import { DOCUMENT_INSTRUCTIONS, ROUTER_INSTRUCTIONS } from '../engine/provider.js';
import { buildSkillCatalog } from '../engine/train/index.js';
import { planConcurrency } from '../gate/concurrency.js';
import { dispatchWithHost, hostSpawner } from '../gate/host-dispatch.js';
import { instanceEstimateBytesOf, snapshotDirFor } from '../gate/probe.js';
import { type LaneDependencies, runReaderLane } from '../lane.js';
import { availableMemory } from '../reader/available-memory.js';
import { capacityForCharacters, MIN_CONTEXT_TOKENS } from '../reader/capacity.js';
import { MAX_CONTEXT_TOKENS } from '../reader/index.js';
import { kvBytesPerToken } from '../reader/memory.js';
import { type ResultRow, skillConfig } from '../signals.js';
import { parseQueries } from '../trigger.js';
import type { MeasureDependencies } from './index.js';

/** What the lane needs from the machine: memory, the pinned model files and a promptfoo child. */
export interface LaneIo {
  readonly availableBytes: () => number;
  readonly instanceBytes: (capacity: number) => Promise<number>;
  readonly snapshot: () => Promise<{ readonly kvPerToken: number; readonly weightsBytes: number }>;
  readonly spawnPromptfoo: (arguments_: readonly string[], cwd: string) => Promise<number>;
}
export interface RowsRequest {
  readonly agentsRoot: string;
  readonly lane: LaneDependencies;
  readonly skills: readonly string[];
  readonly split?: 'train' | 'validation';
}

const baselinePath = (agentsRoot: string, skill: string): string =>
  join(agentsRoot, 'corpus', 'skills', skill, 'baseline.json');
/** The KV capacity of the largest document these skills put in front of the reader. */
const capacityFor = async (agentsRoot: string, skills: readonly string[]): Promise<number> => {
  const sets = await Promise.all(
    skills.map((skill) => loadProbeSets(nodeFileSystem, agentsRoot, skill)),
  );
  return Math.max(
    MIN_CONTEXT_TOKENS,
    ...sets.flat().map((set) => capacityForCharacters(set.document.length)),
  );
};
export const systemLaneIo: LaneIo = {
  availableBytes: availableMemory,
  instanceBytes: (capacity) => instanceEstimateBytesOf(capacity),
  snapshot: async () => {
    const directory = snapshotDirFor(process.env, homedir());
    const config = JSON.parse(await readFile(join(directory, 'config.json'), 'utf8')) as unknown;
    return {
      kvPerToken: kvBytesPerToken(config) ?? 0,
      weightsBytes: Bun.file(join(directory, 'model.safetensors')).size,
    };
  },
  spawnPromptfoo: async (arguments_, cwd) => {
    const logs = join(tmpdir(), 'agents-measure');
    await mkdir(logs, { recursive: true });
    const child = Bun.spawn([...arguments_], {
      cwd,
      env: { ...process.env, PROMPTFOO_DISABLE_TELEMETRY: '1' },
      stderr: Bun.file(join(logs, 'promptfoo.err.log')),
      stdout: Bun.file(join(logs, 'promptfoo.log')),
    });
    return child.exited;
  },
};
export const laneFor = async (
  agentsRoot: string,
  io: LaneIo,
  capacity: number,
): Promise<LaneDependencies> => {
  const sizing = await io.snapshot();
  const plan = planConcurrency({
    freeBytes: io.availableBytes(),
    instanceEstimateBytes: await io.instanceBytes(capacity),
  });
  return {
    capacity: MAX_CONTEXT_TOKENS,
    dispatch: dispatchWithHost,
    instances: async () => plan.instances,
    makeTempDir: () => mkdtemp(join(tmpdir(), 'measure-lane-')),
    providerPath: join(agentsRoot, 'scripts/evals/reader/provider.ts'),
    runPromptfoo: async (configPath) => {
      const resultsPath = configPath.replace(/\.json$/u, '.results.json');
      const exitCode = await io.spawnPromptfoo(
        [
          join(agentsRoot, 'node_modules/.bin/promptfoo'),
          ...['eval', '-c', configPath, '-o', resultsPath],
          ...['--no-cache', '--no-write', '--no-table', '--no-progress-bar'],
        ],
        agentsRoot,
      );
      return { exitCode, resultsPath };
    },
    runtimeEntry: join(agentsRoot, 'scripts/evals/reader/host-connection.ts'),
    sizing,
    spawnHost: hostSpawner,
    toolsRoot: agentsRoot,
  };
};
const readSignals = async (path: string): Promise<Signals | undefined> =>
  (await Bun.file(path).exists())
    ? (JSON.parse(await readFile(path, 'utf8')) as Signals)
    : undefined;
/** Builds one promptfoo config for the named skills, runs it on one host, and reads the rows. */
export const rowsForSkills = async (request: RowsRequest): Promise<readonly ResultRow[]> => {
  const catalog = await buildSkillCatalog(nodeFileSystem, join(request.agentsRoot, 'skills'));
  const receipt = await runReaderLane(
    {
      build: async (runtime, directory) => {
        const tests: unknown[] = [];
        let base: Record<string, unknown> = {};
        for (const skill of request.skills) {
          const config = skillConfig({
            answersDirectory: directory,
            catalog,
            comprehensionInstructions: DOCUMENT_INSTRUCTIONS,
            probeSets: await loadProbeSets(nodeFileSystem, request.agentsRoot, skill),
            routerInstructions: ROUTER_INSTRUCTIONS,
            runtime,
            skill,
            split: request.split,
            triggerQueries: parseQueries(
              await readFile(
                join(request.agentsRoot, 'corpus', 'skills', skill, 'trigger-queries.json'),
                'utf8',
              ),
            ),
          }) as Record<string, unknown>;
          base = config;
          tests.push(...(config.tests as unknown[]));
        }
        const out = join(directory, 'config.json');
        await writeFile(out, JSON.stringify({ ...base, tests }));
        return out;
      },
    },
    request.lane,
  );
  const results = JSON.parse(await readFile(receipt.resultsPath, 'utf8')) as {
    readonly results: { readonly results: readonly ResultRow[] };
  };
  return results.results.results;
};
const writeJson = async (path: string, value: unknown): Promise<void> => {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
};
export const defaultMeasureDependencies = (
  agentsRoot: string,
  io: LaneIo,
  makeLane: (agentsRoot: string, io: LaneIo, capacity: number) => Promise<LaneDependencies>,
): MeasureDependencies => ({
  listSkills: async () =>
    (await readdir(join(agentsRoot, 'skills'), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(),
  readBaseline: (skill) => readSignals(baselinePath(agentsRoot, skill)),
  readDocument: (skill) => readFile(join(agentsRoot, 'skills', skill, 'SKILL.md'), 'utf8'),
  rowsFor: async (skills, split) =>
    rowsForSkills({
      agentsRoot,
      lane: await makeLane(agentsRoot, io, await capacityFor(agentsRoot, skills)),
      skills,
      split,
    }),
  writeBaseline: (skill, signals) => writeJson(baselinePath(agentsRoot, skill), signals),
  writeReport: async (name, text) => {
    await mkdir(join(tmpdir(), 'agents-measure'), { recursive: true });
    await writeFile(join(tmpdir(), 'agents-measure', `${name}.txt`), `${text}\n`);
  },
  writeSignals: (label, skill, signals) =>
    writeJson(join(tmpdir(), 'agents-measure', `${label}-${skill}.json`), signals),
});
