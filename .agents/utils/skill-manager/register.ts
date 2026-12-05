import { createHash } from 'node:crypto';
import type { FileSystem } from '../filesystem.js';
import { formatJson } from '../json-format.js';

export interface RegisterOptions {
  readonly write: boolean;
}

export interface RegisterReport {
  readonly documents: readonly string[];
  readonly manifests: readonly string[];
  readonly written: boolean;
}

export type RegisterSystem = Pick<FileSystem, 'exists' | 'readFile' | 'writeFile'>;

type Substitution = readonly [from: string, to: string];

const REFERENCE = /^skills\/([^/]+)\/references\/([^/]+)\.md$/u;

const dropRepeats = (list: unknown[]): void => {
  const seen = new Set<string>();
  for (let index = 0; index < list.length; index += 1) {
    const key = JSON.stringify(list[index]);
    if (seen.has(key)) {
      list.splice(index, 1);
      index -= 1;
    } else {
      seen.add(key);
    }
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Adds a copy of every list entry that names the skill's SKILL.md artifacts, rewritten for the
// new reference, so a reference document is registered exactly like the skill document.
const childrenOf = (node: unknown): readonly unknown[] =>
  Array.isArray(node) ? node : isRecord(node) ? Object.values(node) : [];

const dedupe = (node: unknown): void => {
  if (Array.isArray(node)) {
    dropRepeats(node);
  }
  for (const child of childrenOf(node)) {
    dedupe(child);
  }
};

const isStringList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const isLeaf = (value: unknown): boolean =>
  typeof value === 'string'
  || (isRecord(value)
    && Object.values(value).every(
      (item) => typeof item !== 'object' || item === null || isStringList(item),
    ));

const mentions = (value: unknown, pairs: readonly Substitution[]): boolean => {
  if (typeof value === 'string') {
    return pairs.some(([from]) => value.includes(from));
  }
  return childrenOf(value).some((child) => mentions(child, pairs));
};

const parseDocument = (document: string): { base: string; skill: string } => {
  const match = REFERENCE.exec(document);
  if (match === null) {
    throw new Error(`Register takes skills/<skill>/references/<name>.md paths, not ${document}.`);
  }
  return { base: match[2] as string, skill: match[1] as string };
};

const queryIdsOf = (text: string): readonly string[] =>
  (JSON.parse(text) as { queries: readonly { id: string }[] }).queries.map((query) => query.id);

const readOptional = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  path: string,
): Promise<string | undefined> => {
  try {
    return await fileSystem.readFile(path, 'utf8');
  } catch {
    return undefined;
  }
};

const requireFiles = async (
  fileSystem: Pick<FileSystem, 'exists'>,
  root: string,
  document: string,
): Promise<void> => {
  const { base, skill } = parseDocument(document);
  const needed = [document, `evals/skills/${skill}/comprehension/references-${base}.json`];
  for (const file of needed) {
    if (!(await fileSystem.exists(`${root}/${file}`))) {
      throw new Error(`Register needs ${file} to exist first.`);
    }
  }
};

const rewrite = (value: unknown, pairs: readonly Substitution[]): unknown => {
  if (typeof value === 'string') {
    return pairs.reduce((text, [from, to]) => text.split(from).join(to), value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewrite(item, pairs));
  }
  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item, pairs)]))
    : value;
};

const cloneEntries = (
  list: unknown[],
  pairs: readonly Substitution[],
  visit: (node: unknown) => void,
): void => {
  for (let index = 0; index < list.length; index += 1) {
    const entry = list[index];
    if (mentions(entry, pairs) && isLeaf(entry)) {
      list.splice(index + 1, 0, rewrite(entry, pairs));
      index += 1;
    } else {
      visit(entry);
    }
  }
};

// Adds a copy of every list entry that names the skill's SKILL.md artifacts, rewritten for the
// new reference, so a reference document is registered exactly like the skill document.
const insertClones = (node: unknown, pairs: readonly Substitution[]): void => {
  if (Array.isArray(node)) {
    cloneEntries(node, pairs, (entry) => insertClones(entry, pairs));
  } else {
    for (const child of childrenOf(node)) {
      insertClones(child, pairs);
    }
  }
};

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

const refreshNode = async (
  node: Record<string, unknown>,
  fileSystem: Pick<FileSystem, 'readFile'>,
  root: string,
): Promise<void> => {
  if (typeof node.sourcePath === 'string' && typeof node.sha256 === 'string') {
    const text = await readOptional(fileSystem, `${root}/${node.sourcePath}`);
    node.sha256 = text === undefined ? node.sha256 : sha256(text);
  }
  if (typeof node.setPath === 'string' && Array.isArray(node.queryIds)) {
    const text = await readOptional(fileSystem, `${root}/${node.setPath}`);
    if (text !== undefined) {
      const ids = queryIdsOf(text);
      node.queryIds = ids;
      node.queryCount = ids.length;
    }
  }
};

// Recomputes every source hash and every comprehension query list from the files on disk.
const refresh = async (
  node: unknown,
  fileSystem: Pick<FileSystem, 'readFile'>,
  root: string,
): Promise<void> => {
  if (isRecord(node)) {
    await refreshNode(node, fileSystem, root);
  }
  for (const child of childrenOf(node)) {
    await refresh(child, fileSystem, root);
  }
};

const substitutionsFor = (skill: string, base: string): readonly Substitution[] => [
  [`evals/skills/${skill}/atoms/SKILL.md`, `evals/skills/${skill}/atoms/references-${base}.md`],
  [
    `evals/skills/${skill}/comprehension/SKILL.json`,
    `evals/skills/${skill}/comprehension/references-${base}.json`,
  ],
  [
    `evals/skills/${skill}/receipts/SKILL.json`,
    `evals/skills/${skill}/receipts/references--${base}.json`,
  ],
  [`skills/${skill}/SKILL.md`, `skills/${skill}/references/${base}.md`],
];

export const registerDocuments = async (
  fileSystem: RegisterSystem,
  agentsRoot: string,
  documents: readonly string[],
  options: RegisterOptions,
): Promise<RegisterReport> => {
  for (const document of documents) {
    await requireFiles(fileSystem, agentsRoot, document);
  }
  const skills = [...new Set(documents.map((document) => parseDocument(document).skill))];
  const manifests = [
    'evals/manifest.json',
    ...skills.map((s) => `evals/skills/${s}/manifest.json`),
  ];
  for (const manifestPath of manifests) {
    const manifest: unknown = JSON.parse(
      await fileSystem.readFile(`${agentsRoot}/${manifestPath}`, 'utf8'),
    );
    for (const document of documents) {
      const { base, skill } = parseDocument(document);
      insertClones(manifest, substitutionsFor(skill, base));
    }
    await refresh(manifest, fileSystem, agentsRoot);
    dedupe(manifest);
    if (options.write) {
      await fileSystem.writeFile(`${agentsRoot}/${manifestPath}`, formatJson(manifest), 'utf8');
    }
  }
  return { documents, manifests, written: options.write };
};
