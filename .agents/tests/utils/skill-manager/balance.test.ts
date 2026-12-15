import { describe, expect, test } from 'bun:test';
import { balanceProbes, balanceSets } from '../../../utils/skill-manager/balance.js';
import { memoryFileSystem } from './maintenance-fixture.js';

const probe = (id: string, expected: string, extra: Record<string, unknown> = {}) => ({
  evidence: id,
  expected,
  id,
  query: `Q ${id}\nA) alpha\nB) bravo\nC) charlie\nD) delta`,
  split: 'train',
  ...extra,
});

describe('balanceProbes', () => {
  test('moves answers off a letter that holds more than half of the train probes', () => {
    const queries = [probe('1', 'B'), probe('2', 'B'), probe('3', 'B'), probe('4', 'A')];
    const moved = balanceProbes(queries);
    expect(moved.length).toBeGreaterThan(0);
    const counts = queries.filter((q) => q.expected === 'B').length;
    expect(counts * 2).toBeLessThanOrEqual(queries.length);
    for (const item of queries) {
      const line = item.query.split('\n').find((row) => row.startsWith(`${item.expected}) `));
      expect(line).toBeDefined();
    }
  });

  test('leaves a balanced set, retired probes, and validation probes alone', () => {
    const queries = [
      probe('1', 'A'),
      probe('2', 'B'),
      probe('3', 'B', { retired: 'x' }),
      probe('4', 'B', { split: 'validation' }),
    ];
    expect(balanceProbes(queries)).toEqual([]);
    expect(balanceProbes([])).toEqual([]);
  });

  test('skips a probe whose options cannot be swapped', () => {
    const queries = [
      { expected: 'B', id: '1', query: 'A) one', split: 'train' },
      { expected: 'B', id: '2', split: 'train' },
    ];
    expect(balanceProbes(queries).length).toBeGreaterThan(0);
    expect(queries.map((q) => q.expected)).toEqual(['B', 'B']);
  });
});

describe('balanceSets', () => {
  const skewed = JSON.stringify({
    kind: 'comprehension',
    queries: [probe('1', 'B'), probe('2', 'B'), probe('3', 'B')],
  });
  const files = {
    '/r/corpus/comprehension/AGENTS.json': skewed,
    '/r/corpus/skills/demo/comprehension/empty.json': JSON.stringify({ kind: 'comprehension' }),
    '/r/corpus/skills/demo/comprehension/notes.md': 'text',
    '/r/corpus/skills/demo/comprehension/SKILL.json': JSON.stringify({
      kind: 'trigger',
      queries: [],
    }),
  };

  test('previews the sets that need balancing without writing', async () => {
    const memory = memoryFileSystem(files);
    const report = await balanceSets(memory.fileSystem, '/r', { write: false });
    expect(report).toEqual({ changed: ['corpus/comprehension/AGENTS.json'], written: false });
    expect(memory.files.get('/r/corpus/comprehension/AGENTS.json')).toBe(skewed);
  });

  test('writes the balanced set', async () => {
    const memory = memoryFileSystem(files);
    await balanceSets(memory.fileSystem, '/r', { write: true });
    const letters = (
      JSON.parse(memory.files.get('/r/corpus/comprehension/AGENTS.json') as string) as {
        queries: { expected: string }[];
      }
    ).queries.map((q) => q.expected);
    expect(letters.filter((letter) => letter === 'B').length * 2).toBeLessThanOrEqual(3);
  });

  test('copes with a root that has no evaluation folders', async () => {
    const memory = memoryFileSystem({});
    expect(await balanceSets(memory.fileSystem, '/r', { write: true })).toEqual({
      changed: [],
      written: true,
    });
  });
});
