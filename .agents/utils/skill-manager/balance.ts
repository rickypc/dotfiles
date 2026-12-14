import { corpusRelativeForRecorded } from '../../scripts/evals/corpus.js';
import type { DirectoryEntry, FileSystem } from '../filesystem.js';
import { formatJson } from '../json-format.js';

export interface BalanceReport {
  readonly changed: readonly string[];
  readonly written: boolean;
}

export type BalanceSystem = Pick<FileSystem, 'readFile' | 'writeFile'> & {
  readonly readdir: NonNullable<FileSystem['readdir']>;
};

interface Probe {
  evidence?: string;
  expected?: string;
  query?: string;
  retired?: string;
  split?: string;
}

const LETTERS = 'ABCD'.split('');

const countLetters = (probes: readonly Probe[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const probe of probes) {
    counts[probe.expected ?? ''] = (counts[probe.expected ?? ''] ?? 0) + 1;
  }
  return counts;
};

const setFiles = async (fileSystem: BalanceSystem, root: string): Promise<readonly string[]> => {
  const entries = async (directory: string): Promise<readonly DirectoryEntry[]> =>
    fileSystem
      .readdir(`${root}/${corpusRelativeForRecorded(directory)}`, { withFileTypes: true })
      .catch(() => []);
  const skills = (await entries('evals/skills'))
    .filter((entry) => entry.isDirectory())
    .map((entry) => `evals/skills/${entry.name}/comprehension`);
  const lists = await Promise.all(
    ['evals/comprehension', ...skills].map(async (directory) =>
      (await entries(directory)).map((entry) => `${directory}/${entry.name}`),
    ),
  );
  return lists.flat().filter((path) => path.endsWith('.json'));
};

const swapOptions = (probe: Probe, from: string, to: string): void => {
  const lines = (probe.query ?? '').split('\n');
  const left = lines.findIndex((line) => line.startsWith(`${from}) `));
  const right = lines.findIndex((line) => line.startsWith(`${to}) `));
  if (left < 0 || right < 0) {
    return;
  }
  const a = (lines[left] as string).slice(3);
  const b = (lines[right] as string).slice(3);
  lines[left] = `${from}) ${b}`;
  lines[right] = `${to}) ${a}`;
  probe.query = lines.join('\n');
  probe.expected = to;
};

// Moves the correct answer of the last probe on the most used letter to the least used letter by
// swapping the two options, until no letter holds more than half of the active train probes.
export const balanceProbes = (queries: readonly Probe[]): readonly string[] => {
  const train = queries.filter((probe) => probe.retired === undefined && probe.split === 'train');
  const moved: string[] = [];
  for (let guard = 0; guard < train.length * 4; guard += 1) {
    const counts = countLetters(train);
    const [top = '', used = 0] = Object.entries(counts).sort((x, y) => y[1] - x[1])[0] ?? [];
    const least = [...LETTERS].sort((x, y) => (counts[x] ?? 0) - (counts[y] ?? 0))[0] as string;
    if (used * 2 <= train.length) {
      break;
    }
    const probe = train.filter((item) => item.expected === top).pop() as Probe;
    swapOptions(probe, top, least);
    moved.push(probe.evidence ?? '');
  }
  return moved;
};

export const balanceSets = async (
  fileSystem: BalanceSystem,
  agentsRoot: string,
  options: { readonly write: boolean },
): Promise<BalanceReport> => {
  const changed: string[] = [];
  for (const file of await setFiles(fileSystem, agentsRoot)) {
    const set = JSON.parse(
      await fileSystem.readFile(`${agentsRoot}/${corpusRelativeForRecorded(file)}`, 'utf8'),
    ) as {
      kind?: string;
      queries?: Probe[];
    };
    if (set.kind === 'comprehension' && balanceProbes(set.queries ?? []).length > 0) {
      changed.push(file);
      if (options.write) {
        await fileSystem.writeFile(
          `${agentsRoot}/${corpusRelativeForRecorded(file)}`,
          formatJson(set),
          'utf8',
        );
      }
    }
  }
  return { changed, written: options.write };
};
