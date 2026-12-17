import { describe, expect, test } from 'bun:test';
import {
  comprehensionTests,
  loadProbeSets,
  type ProbeSet,
} from '../../../scripts/evals/comprehension.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const probes = (target: string, ids: string[], retired: string[] = []) => ({
  queries: ids.map((id) => ({
    expected: 'B',
    id,
    query: `question ${id}`,
    ...(retired.includes(id) ? { retired: 'duplicate' } : {}),
    split: id.startsWith('validation') ? 'validation' : 'train',
  })),
  target,
});
const files: Record<string, string> = {
  '/a/corpus/skills/demo/comprehension/rubric.json': JSON.stringify(
    probes('../rubric.md', ['train-01']),
  ),
  '/a/corpus/skills/demo/comprehension/SKILL.json': JSON.stringify(
    probes(
      '../../../../skills/demo/SKILL.md',
      ['train-01', 'validation-01', 'train-02'],
      ['train-02'],
    ),
  ),
  '/a/corpus/skills/demo/rubric.md': 'rubric text',
  '/a/skills/demo/SKILL.md': 'skill text',
};
const fileSystem: FileSystem = {
  exists: async () => true,
  mkdir: async () => undefined,
  readdir: (async () => [
    { isDirectory: () => true, name: 'nested' },
    { isDirectory: () => false, name: 'rubric.json' },
    { isDirectory: () => false, name: 'notes.md' },
    { isDirectory: () => false, name: 'SKILL.json' },
  ]) as never,
  readFile: async (path) => files[path] ?? '',
  rm: async () => {},
  writeFile: async () => {},
};
describe('loadProbeSets', () => {
  test('reads each listed set with its source document and drops retired probes', async () => {
    const sets = await loadProbeSets(fileSystem, '/a', 'demo');
    expect(sets.map((set) => [set.sourcePath, set.document, set.queries.map((q) => q.id)])).toEqual(
      [
        ['skills/demo/SKILL.md', 'skill text', ['train-01', 'validation-01']],
        ['corpus/skills/demo/rubric.md', 'rubric text', ['train-01']],
      ],
    );
  });
});
describe('comprehensionTests', () => {
  test('makes one test per probe with the document bundle and the expected letter', async () => {
    const sets: readonly ProbeSet[] = await loadProbeSets(fileSystem, '/a', 'demo');
    const tests = comprehensionTests('demo', sets, {
      answersDirectory: '/t',
      instructions: 'Answer.',
    });
    expect(tests.map((test) => test.description)).toEqual([
      'comprehension/demo/0/train-01',
      'comprehension/demo/0/validation-01',
      'comprehension/demo/1/train-01',
    ]);
    const [first] = tests;
    expect(first?.assert).toEqual([{ type: 'contains', value: '"answer":"B"' }]);
    expect(first?.vars.answersPath).toBe('/t/comprehension.demo.0.train-01.answers.json');
    expect(first?.vars.bundle).toEqual({
      document: 'skill text',
      instructions: 'Answer.',
      prompts: [{ query: 'question train-01', query_id: 'comprehension/demo/0/train-01', run: 1 }],
    });
    expect(first?.vars.query).toBe('question train-01');
  });
});
