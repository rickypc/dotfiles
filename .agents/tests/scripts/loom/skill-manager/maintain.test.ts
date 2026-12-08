import { describe, expect, test } from 'bun:test';
import { runBalance, runRegister } from '../../../../scripts/loom/skill-manager/maintain.js';
import type { FileSystem } from '../../../../utils/filesystem.js';
import { memoryFileSystem } from '../../../utils/skill-manager/maintenance-fixture.js';

const probe = (id: string, expected: string) => ({
  evidence: id,
  expected,
  id,
  query: `Q\nA) a\nB) b\nC) c\nD) d`,
  split: 'train',
});

const usage = (): string => 'usage text';

const skewed = JSON.stringify({
  kind: 'comprehension',
  queries: [probe('1', 'B'), probe('2', 'B'), probe('3', 'B')],
});

const asFileSystem = (memory: ReturnType<typeof memoryFileSystem>): FileSystem =>
  ({ ...memory.fileSystem, mkdir: async () => undefined, rm: async () => undefined }) as FileSystem;

describe('runBalance', () => {
  test('previews and writes', async () => {
    const memory = memoryFileSystem({ '/r/evals/comprehension/AGENTS.json': skewed });
    const out: string[] = [];
    await runBalance(['balance', '/r'], (text) => out.push(text), asFileSystem(memory), usage);
    expect(JSON.parse(out[0] as string)).toEqual({
      changed: ['evals/comprehension/AGENTS.json'],
      written: false,
    });
    await runBalance(['balance', '/r', '--write'], (t) => out.push(t), asFileSystem(memory), usage);
    expect(JSON.parse(out[1] as string).written).toBe(true);
    expect(memory.files.get('/r/evals/comprehension/AGENTS.json')).not.toBe(skewed);
  });

  test('rejects a relative root, extra arguments, and a file system without readdir', async () => {
    const memory = memoryFileSystem({});
    const system = asFileSystem(memory);
    await expect(runBalance(['balance', 'r'], () => {}, system, usage)).rejects.toThrow(
      'usage text',
    );
    await expect(runBalance(['balance', '/r', 'x'], () => {}, system, usage)).rejects.toThrow(
      'usage text',
    );
    await expect(
      runBalance(['balance', '/r'], () => {}, { ...system, readdir: undefined }, usage),
    ).rejects.toThrow('cannot list directories');
  });
});

describe('runRegister', () => {
  test('registers a reference and requires at least one path', async () => {
    const memory = memoryFileSystem({
      '/r/evals/manifest.json': '{}\n',
      '/r/evals/skills/demo/comprehension/references-x.json': '{"queries":[]}',
      '/r/evals/skills/demo/manifest.json': '{}\n',
      '/r/skills/demo/references/x.md': '# X\n',
    });
    const out: string[] = [];
    await runRegister(
      ['register', '/r', 'skills/demo/references/x.md', '--write'],
      (text) => out.push(text),
      asFileSystem(memory),
      usage,
    );
    expect(JSON.parse(out[0] as string).written).toBe(true);
    await expect(
      runRegister(['register', '/r'], () => {}, asFileSystem(memory), usage),
    ).rejects.toThrow('usage text');
  });
});
