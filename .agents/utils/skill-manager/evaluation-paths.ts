import { homedir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { corpusPathFor } from '../../scripts/evals/corpus.js';
import { readOptional } from '../../scripts/evals/engine/shared.js';
import type { FileSystem } from '../filesystem.js';

export interface SkillEvaluationPaths {
  readonly central: boolean;
  readonly comprehensionSets: readonly {
    readonly setPath: string;
    readonly sourcePath: string;
    readonly subject: string;
  }[];
  readonly matrixPaths: readonly string[];
  readonly rubricPath: string;
  readonly triggerQueriesPath: string;
}

const skillNamePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export const agentsRootFor = (path: string): string | undefined => {
  const marker = '/.agents/';
  const index = path.indexOf(marker);
  if (index >= 0) {
    return path.slice(0, index + '/.agents'.length);
  }
  return path.endsWith('/.agents') ? path : undefined;
};

/** A skill is central when its agents root keeps a corpus folder for it, as the home agents root does. */
const hasCorpusFolder = async (
  fileSystem: Pick<FileSystem, 'readdir'>,
  agentsRoot: string,
  name: string,
): Promise<boolean> => {
  const entries = await fileSystem
    .readdir?.(corpusPathFor(agentsRoot, 'skills', name), { withFileTypes: true })
    .catch(() => []);
  return (entries?.length ?? 0) > 0;
};

export const isWithin = (path: string, root: string): boolean =>
  path === root || path.startsWith(`${root}/`);

const comprehensionSetsFor = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  agentsRoot: string,
  name: string,
): Promise<SkillEvaluationPaths['comprehensionSets']> => {
  const directory = corpusPathFor(agentsRoot, 'skills', name, 'comprehension');
  const entries =
    (await fileSystem.readdir?.(directory, { withFileTypes: true }).catch(() => [])) ?? [];
  const files = entries
    .filter((entry) => !entry.isDirectory() && entry.name.endsWith('.json'))
    .map((entry) => join(directory, entry.name))
    .sort();
  const sets = [];
  for (const setPath of files) {
    const parsed = JSON.parse(await fileSystem.readFile(setPath, 'utf8')) as { target?: unknown };
    if (typeof parsed.target !== 'string') {
      throw new Error(`Skill comprehension set has no target: ${setPath}`);
    }
    const sourcePath = resolve(join(setPath, '..'), parsed.target);
    if (!isWithin(sourcePath, resolve(agentsRoot))) {
      throw new Error(`Skill comprehension set escapes the agents root: ${setPath}`);
    }
    sets.push({ setPath, sourcePath, subject: `${name}--${basename(setPath, '.json')}` });
  }
  return sets;
};

const centralPathsFor = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  agentsRoot: string,
  name: string,
): Promise<SkillEvaluationPaths> => {
  const sharedRubric = corpusPathFor(agentsRoot, 'rubric.md');
  const skillRubric = corpusPathFor(agentsRoot, 'skills', name, 'rubric.md');
  return {
    central: true,
    comprehensionSets: await comprehensionSetsFor(fileSystem, agentsRoot, name),
    matrixPaths: [corpusPathFor(agentsRoot, 'skills', name, 'cases.jsonl')],
    rubricPath:
      (await readOptional(fileSystem, sharedRubric)) === undefined ? skillRubric : sharedRubric,
    triggerQueriesPath: corpusPathFor(agentsRoot, 'skills', name, 'trigger-queries.json'),
  };
};
const legacyPathsFor = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  skillPath: string,
): Promise<SkillEvaluationPaths> => {
  const evalsPath = join(skillPath, 'evals');
  const entries = await fileSystem.readdir?.(evalsPath, { withFileTypes: true });
  if (!entries) {
    throw new Error('Skill evaluation requires directory listing support.');
  }
  const matrixPaths = entries
    .filter((entry) => !entry.isDirectory() && entry.name.endsWith('.jsonl'))
    .map((entry) => join(evalsPath, entry.name))
    .sort();
  if (matrixPaths.length === 0) {
    throw new Error(`Skill has no evaluation matrix: ${evalsPath}`);
  }
  if (!matrixPaths.includes(join(evalsPath, 'cases.jsonl'))) {
    throw new Error(
      `Skill is missing its canonical evaluation matrix: ${join(evalsPath, 'cases.jsonl')}`,
    );
  }
  const rubricPath = join(evalsPath, 'rubric.md');
  if (!(await readOptional(fileSystem, rubricPath))?.trim()) {
    throw new Error(`Skill is missing a nonblank evaluation rubric: ${rubricPath}`);
  }
  return {
    central: false,
    comprehensionSets: [],
    matrixPaths,
    rubricPath,
    triggerQueriesPath: join(evalsPath, 'trigger-queries.json'),
  };
};

export const markdownFilesUnder = async (
  fileSystem: Pick<FileSystem, 'readdir'>,
  directory: string,
): Promise<readonly string[]> => {
  const entries = (await fileSystem.readdir?.(directory, { withFileTypes: true })) ?? [];
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const child = join(directory, entry.name);
      if (entry.isDirectory()) {
        return markdownFilesUnder(fileSystem, child);
      }
      return extname(entry.name) === '.md' ? [child] : [];
    }),
  );
  return nested.flat().sort();
};

export const skillNameFor = (skillPath: string): string => {
  const name = basename(resolve(skillPath));
  if (!skillNamePattern.test(name)) {
    throw new Error('Skill directory names must use lowercase letters, digits, and hyphens.');
  }
  return name;
};

export const skillEvaluationPathsFor = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  skillPath: string,
): Promise<SkillEvaluationPaths> => {
  const name = skillNameFor(skillPath);
  const agentsRoot = agentsRootFor(skillPath);
  const isHome =
    agentsRoot !== undefined && resolve(agentsRoot) === resolve(join(homedir(), '.agents'));
  if (!agentsRoot || !(isHome || (await hasCorpusFolder(fileSystem, agentsRoot, name)))) {
    return legacyPathsFor(fileSystem, skillPath);
  }
  return centralPathsFor(fileSystem, agentsRoot, name);
};
