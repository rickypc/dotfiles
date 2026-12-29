/**
 * The real wiring of `measure` and `verify`: one reader host, one promptfoo run for every named
 * skill, and the baseline and signal files under the agents root. The logic that totals rows lives
 * in `measure.ts`; this module only joins the lanes, the host and the files.
 */
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeFileSystem } from '../../../utils/filesystem.js';
import { keptSkillDirectoryNames } from '../../../utils/skill-manager/scan-ignore.js';
import type { Signals } from '../check.js';
import { loadDocumentProbeSet, loadProbeSets, type ProbeSet } from '../comprehension.js';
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
import { type ResultRow, skillConfig, unansweredRows } from '../signals.js';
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

const skillFolder = (agentsRoot: string, name: string): string =>
  join(agentsRoot, 'skills', name, 'SKILL.md');
/** An instruction document such as `AGENTS` has no skill folder; its probes live in corpus/comprehension. */
const isDocument = async (agentsRoot: string, name: string): Promise<boolean> =>
  !(await Bun.file(skillFolder(agentsRoot, name)).exists());
const baselinePath = async (agentsRoot: string, name: string): Promise<string> =>
  (await isDocument(agentsRoot, name))
    ? join(agentsRoot, 'corpus', 'comprehension', 'baselines', `${name}.json`)
    : join(agentsRoot, 'corpus', 'skills', name, 'baseline.json');
const probeSetsFor = async (agentsRoot: string, name: string): Promise<readonly ProbeSet[]> =>
  (await isDocument(agentsRoot, name))
    ? loadDocumentProbeSet(nodeFileSystem, agentsRoot, name)
    : loadProbeSets(nodeFileSystem, agentsRoot, name);
/** The KV capacity of the largest document these skills put in front of the reader. */
const capacityFor = async (agentsRoot: string, skills: readonly string[]): Promise<number> => {
  const sets = await Promise.all(skills.map((skill) => probeSetsFor(agentsRoot, skill)));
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
/** The text of a file, or `fallback` when the file does not exist. */
const readOptional = async (path: string, fallback: string): Promise<string> =>
  (await Bun.file(path).exists()) ? readFile(path, 'utf8') : fallback;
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
            probeSets: await probeSetsFor(request.agentsRoot, skill),
            routerInstructions: ROUTER_INSTRUCTIONS,
            runtime,
            skill,
            split: request.split,
            triggerQueries: parseQueries(
              await readOptional(
                join(request.agentsRoot, 'corpus', 'skills', skill, 'trigger-queries.json'),
                '{"queries":[]}',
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
  const rows = results.results.results;
  const unanswered = unansweredRows(rows);
  if (unanswered.length > 0) {
    const first = unanswered[0] as { readonly description: string; readonly reason: string };
    throw new Error(
      `The reader gave no answer to ${unanswered.length} of ${rows.length} probes, so nothing was measured. First: ${first.description}: ${first.reason}`,
    );
  }
  return rows;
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
  listSkills: async () => {
    const entries = await readdir(join(agentsRoot, 'skills'), { withFileTypes: true });
    const skills = keptSkillDirectoryNames(entries.filter((entry) => entry.isDirectory()));
    const documents = (
      await readdir(join(agentsRoot, 'corpus', 'comprehension'), { withFileTypes: true }).catch(
        () => [],
      )
    )
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name.replace(/\.json$/u, ''));
    return [...skills, ...documents].sort();
  },
  readBaseline: async (skill) => readSignals(await baselinePath(agentsRoot, skill)),
  readDocument: async (skill) =>
    (await Bun.file(join(agentsRoot, 'skills', skill, 'SKILL.md')).exists())
      ? readFile(join(agentsRoot, 'skills', skill, 'SKILL.md'), 'utf8')
      : readFile(join(agentsRoot, `${skill}.md`), 'utf8'),
  rowsFor: async (skills, split) =>
    rowsForSkills({
      agentsRoot,
      lane: await makeLane(agentsRoot, io, await capacityFor(agentsRoot, skills)),
      skills,
      split,
    }),
  writeBaseline: async (skill, signals) =>
    writeJson(await baselinePath(agentsRoot, skill), signals),
  writeReport: async (name, text) => {
    await mkdir(join(tmpdir(), 'agents-measure'), { recursive: true });
    await writeFile(join(tmpdir(), 'agents-measure', `${name}.txt`), `${text}\n`);
  },
  writeSignals: (label, skill, signals) =>
    writeJson(join(tmpdir(), 'agents-measure', `${label}-${skill}.json`), signals),
});
