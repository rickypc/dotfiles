import { expect, mock, test } from 'bun:test';
import * as path from 'node:path';
import realMatter from 'gray-matter';
import * as realPacket from '../../../../../scripts/evals/engine/packet.js';
import * as realProvider from '../../../../../scripts/evals/engine/provider.js';
import * as realTrainErrors from '../../../../../scripts/evals/engine/train/errors.js';
import type {} from '../../../../../scripts/evals/engine/train/index.js';
import type { FileSystem } from '../../../../../utils/filesystem.js';
import * as realFilesystem from '../../../../../utils/filesystem.js';

mock.module('node:path', () => path);
mock.module('gray-matter', () => ({ default: realMatter }));
mock.module('../filesystem.js', () => realFilesystem);
mock.module('./packet.js', () => realPacket);
mock.module('./provider.js', () => realProvider);
mock.module('./train-errors.js', () => realTrainErrors);

const {
  buildSkillCatalog,
  loadTriggerQuerySet,
  parseTriggerQuerySet,
  querySetBalanceProblems,
  TriggerQuerySetError,
} = await import('../../../../../scripts/evals/engine/train/index.js');

const SOURCE_PATH = '/agents/skills/skill-manager/evals/trigger-queries.json';

const querySetJson = JSON.stringify(
  {
    queries: [
      { id: 'train-01', query: 'Create a new Agent Skill.', should_trigger: true, split: 'train' },
      {
        id: 'train-02',
        query: 'Install the spreadsheet skill.',
        should_trigger: false,
        split: 'train',
      },
      {
        id: 'validation-01',
        query: 'Review this skill package.',
        should_trigger: true,
        split: 'validation',
      },
      {
        id: 'validation-02',
        query: 'Convert this JSON to YAML.',
        should_trigger: false,
        split: 'validation',
      },
    ],
    runs_per_query: 3,
    skill_name: 'skill-manager',
    splits: {
      train: 'Use only failures from this split to revise description.',
      validation: 'Keep fixed and hidden from revision decisions.',
    },
  },
  null,
  2,
);

const querySet = parseTriggerQuerySet(querySetJson, SOURCE_PATH);

const readFileSystemFor = (
  files: Readonly<Record<string, string>>,
): Pick<FileSystem, 'readFile'> => ({
  readFile: async (filePath: string) => {
    const content = files[filePath];
    if (content === undefined) {
      throw new Error(`Missing ${filePath}`);
    }
    return content;
  },
});

test('parses the authored query set without re-splitting it', () => {
  expect(querySet).toEqual({
    kind: 'routing',
    queries: [
      { id: 'train-01', query: 'Create a new Agent Skill.', shouldTrigger: true, split: 'train' },
      {
        id: 'train-02',
        query: 'Install the spreadsheet skill.',
        shouldTrigger: false,
        split: 'train',
      },
      {
        id: 'validation-01',
        query: 'Review this skill package.',
        shouldTrigger: true,
        split: 'validation',
      },
      {
        id: 'validation-02',
        query: 'Convert this JSON to YAML.',
        shouldTrigger: false,
        split: 'validation',
      },
    ],
    runsPerQuery: 3,
    skillName: 'skill-manager',
    sourcePath: SOURCE_PATH,
    splits: {
      train: 'Use only failures from this split to revise description.',
      validation: 'Keep fixed and hidden from revision decisions.',
    },
  });
});

test('rejects a query set with too few repeated runs', () => {
  const content = JSON.stringify({ ...JSON.parse(querySetJson), runs_per_query: 2 });
  expect(() => parseTriggerQuerySet(content, SOURCE_PATH)).toThrow(TriggerQuerySetError);
  expect(() => parseTriggerQuerySet(content, SOURCE_PATH)).toThrow('at least 3');
  const fractional = JSON.stringify({ ...JSON.parse(querySetJson), runs_per_query: 3.5 });
  expect(() => parseTriggerQuerySet(fractional, SOURCE_PATH)).toThrow('integer');
});

test('rejects an unknown kind and a comprehension set without a target', () => {
  const base = JSON.parse(querySetJson) as Record<string, unknown>;
  expect(() =>
    parseTriggerQuerySet(JSON.stringify({ ...base, kind: 'other' }), SOURCE_PATH),
  ).toThrow('routing or comprehension');
  expect(() =>
    parseTriggerQuerySet(JSON.stringify({ ...base, kind: 'comprehension' }), SOURCE_PATH),
  ).toThrow('requires a target');
});

test('rejects a blank retirement reason on a query', () => {
  const parsed = JSON.parse(querySetJson) as { queries: Record<string, unknown>[] };
  parsed.queries[0] = { ...parsed.queries[0], retired: ' ' };
  expect(() => parseTriggerQuerySet(JSON.stringify(parsed), SOURCE_PATH)).toThrow('reason string');
});

test('rejects duplicate query ids', () => {
  const parsed = JSON.parse(querySetJson) as { queries: { id: string }[] };
  parsed.queries[1] = { ...(parsed.queries[1] ?? {}), id: 'train-01' };
  const content = JSON.stringify(parsed);
  expect(() => parseTriggerQuerySet(content, SOURCE_PATH)).toThrow('duplicate query id train-01');
});

test('rejects an unknown split name', () => {
  const parsed = JSON.parse(querySetJson) as { queries: { split: string }[] };
  parsed.queries[0] = { ...(parsed.queries[0] ?? {}), split: 'heldout' };
  expect(() => parseTriggerQuerySet(JSON.stringify(parsed), SOURCE_PATH)).toThrow(
    'unknown split heldout',
  );
});

test('rejects incomplete query records and non-objects', () => {
  const base = JSON.parse(querySetJson) as { queries: unknown[] };
  expect(() =>
    parseTriggerQuerySet(JSON.stringify({ ...base, queries: [{}] }), SOURCE_PATH),
  ).toThrow('requires an id, a query string');
  expect(() =>
    parseTriggerQuerySet(JSON.stringify({ ...base, queries: ['nope'] }), SOURCE_PATH),
  ).toThrow('not an object');
  const noBoolean = JSON.parse(querySetJson) as { queries: { should_trigger: unknown }[] };
  noBoolean.queries[0] = { ...(noBoolean.queries[0] ?? {}), should_trigger: 'yes' };
  expect(() => parseTriggerQuerySet(JSON.stringify(noBoolean), SOURCE_PATH)).toThrow(
    'boolean should_trigger',
  );
  expect(() => parseTriggerQuerySet(JSON.stringify({ ...base, queries: [] }), SOURCE_PATH)).toThrow(
    'nonempty query array',
  );
  expect(() =>
    parseTriggerQuerySet(JSON.stringify({ ...base, skill_name: '  ' }), SOURCE_PATH),
  ).toThrow('nonempty query array');
  expect(() =>
    parseTriggerQuerySet(JSON.stringify({ ...base, splits: 'fixed' }), SOURCE_PATH),
  ).toThrow('splits must map split names');
});

test('names the file and line of malformed query-set JSON', () => {
  const content = '{\n  "skill_name": "skill-manager",\n  bad\n}';
  expect(() => parseTriggerQuerySet(content, SOURCE_PATH)).toThrow(
    `${SOURCE_PATH}:3 is not valid JSON`,
  );
  const escaped = '{\n  "skill_name": "a\\"b",\n  bad\n}';
  expect(() => parseTriggerQuerySet(escaped, SOURCE_PATH)).toThrow(
    `${SOURCE_PATH}:3 is not valid JSON`,
  );
  const unterminated = '{\n  "skill_name": "skill-manager"';
  expect(() => parseTriggerQuerySet(unterminated, SOURCE_PATH)).toThrow(
    `${SOURCE_PATH}:1 is not valid JSON`,
  );
});

test('loads a missing query set as a typed missing input', async () => {
  expect(
    loadTriggerQuerySet(readFileSystemFor({}), '/missing/trigger-queries.json'),
  ).rejects.toThrow('the trigger query set is missing');
});

test('loads an authored query set through the injected reader', async () => {
  expect(
    loadTriggerQuerySet(readFileSystemFor({ [SOURCE_PATH]: querySetJson }), SOURCE_PATH),
  ).resolves.toEqual(querySet);
});

test('builds the skill catalog from frontmatter and sorts it deterministically', async () => {
  const files: Record<string, string> = {
    '/agents/skills/knowledge-base/SKILL.md':
      '---\nname: knowledge-base\ndescription: KB owner.\n---\n# KB',
    '/agents/skills/no-name/SKILL.md': '---\ndescription: Missing name.\n---\n# No name',
    '/agents/skills/skill-manager/SKILL.md':
      '---\nname: skill-manager\ndescription: Skill owner.\n---\n# SM',
  };
  const fileSystem: Pick<FileSystem, 'readFile' | 'readdir'> = {
    readdir: async () => [
      { isDirectory: () => true, name: 'skill-manager' },
      { isDirectory: () => true, name: 'knowledge-base' },
      { isDirectory: () => true, name: 'no-name' },
      { isDirectory: () => true, name: 'broken' },
      { isDirectory: () => false, name: 'README.md' },
    ],
    readFile: async (filePath: string) => {
      const content = files[filePath];
      if (content === undefined) {
        throw new Error(`Missing ${filePath}`);
      }
      return content;
    },
  };
  expect(buildSkillCatalog(fileSystem, '/agents/skills')).resolves.toEqual([
    { description: 'KB owner.', name: 'knowledge-base' },
    { description: 'Missing name.', name: 'no-name' },
    { description: 'Skill owner.', name: 'skill-manager' },
  ]);
});

test('requires directory listing support for the catalog', async () => {
  expect(buildSkillCatalog(readFileSystemFor({}), '/agents/skills')).rejects.toThrow(
    'directory listing support',
  );
});

const balancedSet = (overrides: Record<string, unknown> = {}, queries?: unknown[]) =>
  parseTriggerQuerySet(
    JSON.stringify({
      pass_threshold: 0.5,
      queries: queries ?? [
        ...['a', 'b'].flatMap((suffix) =>
          ['train', 'validation'].flatMap((split) => [
            {
              id: `${split}-yes-${suffix}`,
              query: `yes ${split} ${suffix}`,
              should_trigger: true,
              split,
            },
            {
              id: `${split}-no-${suffix}`,
              query: `no ${split} ${suffix}`,
              should_trigger: false,
              split,
            },
          ]),
        ),
      ],
      runs_per_query: 3,
      skill_name: 'skill-manager',
      ...overrides,
    }),
    SOURCE_PATH,
  );

test('accepts a balanced query set and reports imbalance and duplicate text', () => {
  expect(querySetBalanceProblems(balancedSet())).toEqual([]);
  const skewed = balancedSet({}, [
    { id: 't1', query: 'Same text', should_trigger: true, split: 'train' },
    { id: 't2', query: ' same   TEXT ', should_trigger: true, split: 'train' },
    { id: 't3', query: 'other', should_trigger: false, split: 'train' },
    { id: 'v1', query: 'v one', should_trigger: true, split: 'validation' },
    { id: 'v2', query: 'v two', should_trigger: true, split: 'validation' },
    { id: 'v3', query: 'v three', should_trigger: false, split: 'validation' },
    { id: 'v4', query: 'v four', should_trigger: false, split: 'validation' },
  ]);
  const problems = querySetBalanceProblems(skewed);
  expect(problems[0]).toBe('Query t2 duplicates the text of an earlier query.');
  expect(problems[1]).toContain('Split train needs at least two');
  expect(problems).toHaveLength(2);
  const lopsided = balancedSet({}, [
    ...Array.from({ length: 8 }, (_, index) => ({
      id: `p${index}`,
      query: `positive ${index}`,
      should_trigger: true,
      split: 'train',
    })),
    { id: 'n1', query: 'neg 1', should_trigger: false, split: 'train' },
    { id: 'n2', query: 'neg 2', should_trigger: false, split: 'train' },
    { id: 'v1', query: 'v1', should_trigger: true, split: 'validation' },
    { id: 'v2', query: 'v2', should_trigger: true, split: 'validation' },
    { id: 'v3', query: 'v3', should_trigger: false, split: 'validation' },
    { id: 'v4', query: 'v4', should_trigger: false, split: 'validation' },
  ]);
  expect(querySetBalanceProblems(lopsided)).toHaveLength(1);
});
const comprehensionJson = (expected: unknown) =>
  JSON.stringify({
    kind: 'comprehension',
    queries: [
      {
        expected,
        id: 'train-01',
        query: 'Which is right?\nA) one\nB) two',
        split: 'train',
      },
    ],
    runs_per_query: 3,
    skill_name: 'skill-manager',
    splits: { train: 'train', validation: 'validation' },
    target: '../../SKILL.md',
  });
test('reads a comprehension set whose expected letter matches a lettered option', () => {
  const parsed = parseTriggerQuerySet(comprehensionJson('B'), SOURCE_PATH);
  expect(parsed.kind).toBe('comprehension');
  expect(querySetBalanceProblems(parsed)).toEqual([]);
});
test('rejects a comprehension probe whose expected letter has no option line', () => {
  for (const expected of [undefined, 'Z', 'D']) {
    expect(() => parseTriggerQuerySet(comprehensionJson(expected), SOURCE_PATH)).toThrow(
      'needs an expected letter',
    );
  }
});
