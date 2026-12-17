/**
 * The comprehension lane: the reader answers multiple-choice probes about one document, and a
 * built-in text assertion checks the letter. A probe set names its source document in its
 * `target` field; a retired probe stays in its file and is never measured.
 */
import { relative, resolve } from 'node:path';
import type { FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';
export interface ComprehensionTest {
  readonly assert: readonly { readonly type: 'contains'; readonly value: string }[];
  readonly description: string;
  readonly vars: {
    readonly answersPath: string;
    readonly bundle: {
      readonly document: string;
      readonly instructions: string;
      readonly prompts: readonly {
        readonly query: string;
        readonly query_id: string;
        readonly run: 1;
      }[];
    };
    readonly query: string;
  };
}
/** Reads every probe set a skill's manifest lists, with the text of its source document. */
export interface ProbeQuery {
  readonly expected: string;
  readonly id: string;
  readonly query: string;
  readonly retired?: unknown;
  readonly split: string;
}
export interface ProbeSet {
  readonly document: string;
  readonly queries: readonly ProbeQuery[];
  readonly setPath: string;
  readonly sourcePath: string;
}
export const comprehensionTests = (
  skill: string,
  sets: readonly ProbeSet[],
  request: { readonly answersDirectory: string; readonly instructions: string },
): readonly ComprehensionTest[] =>
  sets.flatMap((set, index) =>
    set.queries.map((query) => {
      const id = `comprehension/${skill}/${index}/${query.id}`;
      return {
        assert: [{ type: 'contains' as const, value: `"answer":"${query.expected}"` }],
        description: id,
        vars: {
          answersPath: `${request.answersDirectory}/${id.replaceAll('/', '.')}.answers.json`,
          bundle: {
            document: set.document,
            instructions: request.instructions,
            prompts: [{ query: query.query, query_id: id, run: 1 as const }],
          },
          query: query.query,
        },
      };
    }),
  );

/** The probe set of an instruction document: `corpus/comprehension/<name>.json`, one file. */
export const loadDocumentProbeSet = async (
  fileSystem: FileSystem,
  agentsRoot: string,
  name: string,
): Promise<readonly ProbeSet[]> => {
  const directory = `${agentsRoot}/corpus/comprehension`;
  const set = JSON.parse(await readText(fileSystem, `${directory}/${name}.json`)) as {
    queries: readonly ProbeQuery[];
    target: string;
  };
  const sourcePath = relative(agentsRoot, resolve(directory, set.target));
  return [
    {
      document: await readText(fileSystem, `${agentsRoot}/${sourcePath}`),
      queries: set.queries.filter((query) => query.retired === undefined),
      setPath: `corpus/comprehension/${name}.json`,
      sourcePath,
    },
  ];
};
export const loadProbeSets = async (
  fileSystem: FileSystem,
  agentsRoot: string,
  skill: string,
): Promise<readonly ProbeSet[]> => {
  const directory = `${agentsRoot}/corpus/skills/${skill}/comprehension`;
  const entries = (await fileSystem.readdir?.(directory, { withFileTypes: true })) ?? [];
  const names = entries
    .filter((entry) => !entry.isDirectory() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  return Promise.all(
    names.map(async (name) => {
      const set = JSON.parse(await readText(fileSystem, `${directory}/${name}`)) as {
        queries: readonly ProbeQuery[];
        target: string;
      };
      const sourcePath = relative(agentsRoot, resolve(directory, set.target));
      return {
        document: await readText(fileSystem, `${agentsRoot}/${sourcePath}`),
        queries: set.queries.filter((query) => query.retired === undefined),
        setPath: `corpus/skills/${skill}/comprehension/${name}`,
        sourcePath,
      };
    }),
  );
};
/** One test per live probe: the document is the bundle, the expected letter is the assertion. */
