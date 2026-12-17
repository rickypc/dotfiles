import { join } from 'node:path';
import matter from 'gray-matter';
import { errorMessage } from '../../../../utils/cli/errors.js';
import type { FileSystem } from '../../../../utils/filesystem.js';
import { keptSkillDirectoryNames } from '../../../../utils/skill-manager/scan-ignore.js';
import type { SkillCatalogEntry } from '../provider.js';
import { isRecord } from '../shared.js';
import { TriggerQuerySetError } from './errors.js';
import { MeasurementError } from './measurement-error.js';

interface QuerySetEnvelope {
  readonly kind: QuerySetKind;
  readonly queries: unknown[];
  readonly runsPerQuery: number;
  readonly skillName: string;
  readonly splits: Readonly<Record<string, string>>;
  readonly target?: string;
}

export type QuerySetKind = 'comprehension' | 'routing';

export type QuerySplit = 'train' | 'validation';

interface StringScanner {
  escaped: boolean;
  inString: boolean;
}

export interface TriggerQuery {
  readonly expected?: string;
  readonly id: string;
  readonly query: string;
  readonly retired?: string;
  readonly shouldTrigger: boolean;
  readonly split: QuerySplit;
}

export interface TriggerQuerySet {
  readonly kind: QuerySetKind;
  readonly queries: readonly TriggerQuery[];
  readonly runsPerQuery: number;
  readonly skillName: string;
  readonly sourcePath: string;
  readonly splits: Readonly<Record<string, string>>;
  readonly target?: string;
}

export { TriggerQuerySetError } from './errors.js';
export { MeasurementError } from './measurement-error.js';

const querySplits: Readonly<Record<QuerySplit, true>> = { train: true, validation: true };

const lineFor = (content: string, index: number): number =>
  content.slice(0, Math.max(index, 0)).split('\n').length;

const nonEmptyString = (value: unknown): string =>
  typeof value === 'string' && value.trim() ? value : '';

const structuralCharacters = new Set([
  '{',
  '}',
  '[',
  ']',
  ',',
  ':',
  '.',
  '"',
  '-',
  '+',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  ' ',
  '\t',
  '\n',
  '\r',
  't',
  'r',
  'u',
  'e',
  'f',
  'a',
  'l',
  's',
  'n',
]);

export const activeQueriesOf = (querySet: TriggerQuerySet): readonly TriggerQuery[] =>
  querySet.queries.filter(({ retired }) => retired === undefined);

const comprehensionAnswerFrom = (
  entry: Record<string, unknown>,
  id: string,
  query: string,
  sourcePath: string,
  kind: QuerySetKind,
): string | undefined => {
  if (kind === 'routing') {
    return undefined;
  }
  const expected = entry.expected;
  if (
    typeof expected !== 'string'
    || !/^[A-F]$/u.test(expected)
    || !new RegExp(`(?:^|\\n)${expected}\\)`, 'u').test(query)
  ) {
    throw new TriggerQuerySetError(
      `${sourcePath}: probe ${id} needs an expected letter A-F that matches a lettered option line such as "B) ..." in its query.`,
    );
  }
  return expected;
};

const frontmatterString = (parsed: matter.GrayMatterFile<string>, key: string): string => {
  const value = (parsed.data as Record<string, unknown>)[key];
  return typeof value === 'string' ? value.trim() : '';
};

export const buildSkillCatalog = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  skillsRoot: string,
): Promise<readonly SkillCatalogEntry[]> => {
  const readdir = fileSystem.readdir;
  if (!readdir) {
    throw new MeasurementError('Skill catalog discovery requires directory listing support.');
  }
  const entries = await readdir(skillsRoot, { withFileTypes: true });
  const catalogs = await Promise.all(
    keptSkillDirectoryNames(entries.filter((entry) => entry.isDirectory())).map(
      async (directory) => {
        const skillFile = join(skillsRoot, directory, 'SKILL.md');
        try {
          const parsed = matter(await fileSystem.readFile(skillFile, 'utf8'));
          const name = frontmatterString(parsed, 'name') || directory;
          const description = frontmatterString(parsed, 'description');
          return { description, name };
        } catch {
          return undefined;
        }
      },
    ),
  );
  const catalog = catalogs.filter((entry): entry is SkillCatalogEntry => entry !== undefined);
  return catalog.sort((left, right) => left.name.localeCompare(right.name, 'en'));
};

const kindFrom = (
  parsed: Record<string, unknown>,
  sourcePath: string,
): { readonly kind: QuerySetKind; readonly target?: string } => {
  const kind = parsed.kind ?? 'routing';
  if (kind !== 'routing' && kind !== 'comprehension') {
    throw new TriggerQuerySetError(`${sourcePath}: kind must be routing or comprehension.`);
  }
  const target = parsed.target;
  if (kind === 'routing') {
    return { kind };
  }
  if (typeof target !== 'string' || !target.trim()) {
    throw new TriggerQuerySetError(
      `${sourcePath}: a comprehension set requires a target path relative to the set file.`,
    );
  }
  return { kind, target };
};

const normalizedQuery = (query: string): string =>
  query.trim().toLowerCase().replaceAll(/\s+/gu, ' ');

const polarityProblems = (inSplit: readonly TriggerQuery[], split: string): string[] => {
  const positives = inSplit.filter(({ shouldTrigger }) => shouldTrigger).length;
  const negatives = inSplit.length - positives;
  return Math.min(positives, negatives) < 2 || Math.min(positives, negatives) * 3 < inSplit.length
    ? [
        `Split ${split} needs at least two should-trigger and two near-miss queries and at least one third of each polarity (${positives} positive, ${negatives} negative).`,
      ]
    : [];
};

const scanStringChar = (scanner: StringScanner, character: string): void => {
  if (scanner.escaped) {
    scanner.escaped = false;
    return;
  }
  if (character === '\\') {
    scanner.escaped = true;
    return;
  }
  if (character === '"') {
    scanner.inString = false;
  }
};

const invalidTokenLine = (content: string): number | undefined => {
  const scanner: StringScanner = { escaped: false, inString: false };
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index] ?? '';
    if (scanner.inString) {
      scanStringChar(scanner, character);
      continue;
    }
    if (character === '"') {
      scanner.inString = true;
      continue;
    }
    if (!structuralCharacters.has(character)) {
      return lineFor(content, index);
    }
  }
  return undefined;
};

const jsonErrorLine = (content: string): number => invalidTokenLine(content) ?? 1;

const parseJson = (content: string, sourcePath: string): Record<string, unknown> => {
  try {
    return JSON.parse(content) as Record<string, unknown>;
  } catch (error) {
    const message = errorMessage(error);
    throw new TriggerQuerySetError(
      `${sourcePath}:${jsonErrorLine(content)} is not valid JSON: ${message}`,
    );
  }
};

// A routing set keeps balanced polarity per split. A comprehension set has no balance rule: it is
// measured as one rate, so no split minimum or answer-letter spread applies.
const splitBalanceProblems = (
  kind: TriggerQuerySet['kind'],
  split: QuerySplit,
  active: readonly TriggerQuery[],
): readonly string[] =>
  kind === 'comprehension'
    ? []
    : polarityProblems(
        active.filter((query) => query.split === split),
        split,
      );
export const querySetBalanceProblems = (querySet: TriggerQuerySet): readonly string[] => {
  const problems: string[] = [];
  const seen = new Set<string>();
  const active = activeQueriesOf(querySet);
  for (const { id, query } of active) {
    const key = normalizedQuery(query);
    if (seen.has(key)) {
      problems.push(`Query ${id} duplicates the text of an earlier query.`);
    }
    seen.add(key);
  }
  for (const split of ['train', 'validation'] as const) {
    problems.push(...splitBalanceProblems(querySet.kind, split, active));
  }
  return problems;
};

const splitFrom = (entry: Record<string, unknown>, id: string, sourcePath: string): QuerySplit => {
  const split = entry.split;
  if (typeof split !== 'string' || !Object.hasOwn(querySplits, split)) {
    throw new TriggerQuerySetError(
      `${sourcePath}: query ${id} uses an unknown split ${String(split)}; expected train or validation.`,
    );
  }
  return split as QuerySplit;
};

const splitsFrom = (
  parsed: Record<string, unknown>,
  sourcePath: string,
): Readonly<Record<string, string>> => {
  const splits = parsed.splits;
  if (
    splits !== undefined
    && (!isRecord(splits) || Object.values(splits).some((value) => typeof value !== 'string'))
  ) {
    throw new TriggerQuerySetError(
      `${sourcePath}: splits must map split names to nonempty guidance strings.`,
    );
  }
  return (splits ?? {}) as Readonly<Record<string, string>>;
};

const envelopeFor = (parsed: Record<string, unknown>, sourcePath: string): QuerySetEnvelope => {
  const skillName = nonEmptyString(parsed.skill_name);
  const queries = parsed.queries;
  if (!skillName || !Array.isArray(queries) || queries.length === 0) {
    throw new TriggerQuerySetError(
      `${sourcePath}: a query set requires a skill name and a nonempty query array.`,
    );
  }
  const runsPerQuery = parsed.runs_per_query;
  if (typeof runsPerQuery !== 'number' || !Number.isSafeInteger(runsPerQuery) || runsPerQuery < 3) {
    throw new TriggerQuerySetError(
      `${sourcePath}: runs_per_query must be an integer of at least 3.`,
    );
  }
  return {
    ...kindFrom(parsed, sourcePath),
    queries,
    runsPerQuery,
    skillName,
    splits: splitsFrom(parsed, sourcePath),
  };
};

const triggerQueryFrom = (
  entry: unknown,
  index: number,
  sourcePath: string,
  seenIds: ReadonlySet<string>,
  kind: QuerySetKind,
): TriggerQuery => {
  const position = index + 1;
  if (!isRecord(entry)) {
    throw new TriggerQuerySetError(`${sourcePath}: query ${position} is not an object.`);
  }
  const id = nonEmptyString(entry.id);
  const query = nonEmptyString(entry.query);
  const shouldTrigger = kind === 'comprehension' ? true : entry.should_trigger;
  if (!id || !query || typeof shouldTrigger !== 'boolean') {
    throw new TriggerQuerySetError(
      `${sourcePath}: query ${position} requires an id, a query string, and a boolean should_trigger.`,
    );
  }
  if (seenIds.has(id)) {
    throw new TriggerQuerySetError(`${sourcePath}: duplicate query id ${id}.`);
  }
  const split = splitFrom(entry, id, sourcePath);
  const retired = entry.retired;
  if (retired !== undefined && !nonEmptyString(retired)) {
    throw new TriggerQuerySetError(`${sourcePath}: query ${id} retired needs a reason string.`);
  }
  const expected = comprehensionAnswerFrom(entry, id, query, sourcePath, kind);
  return {
    ...(expected ? { expected } : {}),
    id,
    query,
    ...(typeof retired === 'string' ? { retired } : {}),
    shouldTrigger,
    split,
  };
};

export const parseTriggerQuerySet = (content: string, sourcePath: string): TriggerQuerySet => {
  const parsed = parseJson(content, sourcePath);
  const envelope = envelopeFor(parsed, sourcePath);
  const ids = new Set<string>();
  const queries = envelope.queries.map((entry, index) => {
    const triggerQuery = triggerQueryFrom(entry, index, sourcePath, ids, envelope.kind);
    ids.add(triggerQuery.id);
    return triggerQuery;
  });
  return { ...envelope, queries, sourcePath };
};

export const loadTriggerQuerySet = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  path: string,
): Promise<TriggerQuerySet> => {
  let content: string;
  try {
    content = await fileSystem.readFile(path, 'utf8');
  } catch {
    throw new TriggerQuerySetError(
      `${path}: the trigger query set is missing; no fabricated query set is accepted.`,
    );
  }
  return parseTriggerQuerySet(content, path);
};
