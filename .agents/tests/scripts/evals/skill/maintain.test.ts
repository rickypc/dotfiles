import { describe, expect, test } from 'bun:test';
import {
  runBalance,
  runComprehension,
  runRegister,
} from '../../../../scripts/evals/skill/maintain.js';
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
    const memory = memoryFileSystem({ '/r/corpus/comprehension/AGENTS.json': skewed });
    const out: string[] = [];
    await runBalance(['balance', '/r'], (text) => out.push(text), asFileSystem(memory), usage);
    expect(JSON.parse(out[0] as string)).toEqual({
      changed: ['corpus/comprehension/AGENTS.json'],
      written: false,
    });
    await runBalance(['balance', '/r', '--write'], (t) => out.push(t), asFileSystem(memory), usage);
    expect(JSON.parse(out[1] as string).written).toBe(true);
    expect(memory.files.get('/r/corpus/comprehension/AGENTS.json')).not.toBe(skewed);
  });

  test('rejects a relative root, extra arguments, and a file system without readdir', async () => {
    const memory = memoryFileSystem({});
    const system = asFileSystem(memory);
    expect(runBalance(['balance', 'r'], () => {}, system, usage)).rejects.toThrow('usage text');
    expect(runBalance(['balance', '/r', 'x'], () => {}, system, usage)).rejects.toThrow(
      'usage text',
    );
    expect(
      runBalance(['balance', '/r'], () => {}, { ...system, readdir: undefined }, usage),
    ).rejects.toThrow('cannot list directories');
  });
});

describe('runRegister', () => {
  test('registers a reference and requires at least one path', async () => {
    const memory = memoryFileSystem({
      '/r/corpus/manifest.json': '{}\n',
      '/r/corpus/skills/demo/comprehension/references-x.json': '{"queries":[]}',
      '/r/corpus/skills/demo/manifest.json': '{}\n',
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
    expect(runRegister(['register', '/r'], () => {}, asFileSystem(memory), usage)).rejects.toThrow(
      'usage text',
    );
  });
});

const DEMO_SKILL = `# Demo

## 1. Role

Own the demo lane. Every demo must carry a state file.

A demo never runs without a human who will close it.

## 2. Usage

The caller always passes one session id and never a port.

Only the derived port is bound, so a second listener cannot appear.
`;

describe('runComprehension', () => {
  test('drafts a set for a central skill document and refuses to overwrite one', async () => {
    const memory = memoryFileSystem({
      '/r/corpus/skills/demo/manifest.json': '{}\n',
      '/r/skills/demo/SKILL.md': DEMO_SKILL,
    });
    const out: string[] = [];
    await runComprehension(
      ['comprehension', '/r', 'skills/demo/SKILL.md', '--write'],
      (text) => out.push(text),
      asFileSystem(memory),
      usage,
    );
    const draft = JSON.parse(out[0] as string);
    expect(draft.status).toBe('written');
    expect(draft.setPath).toBe('corpus/skills/demo/comprehension/SKILL.json');
    expect(draft.probeCount).toBe(4);
    expect(memory.files.get('/r/corpus/skills/demo/comprehension/SKILL.json')).toContain(
      '"kind": "comprehension"',
    );
    const reason = await runComprehension(
      ['comprehension', '/r', 'skills/demo/SKILL.md'],
      () => {},
      asFileSystem(memory),
      usage,
    ).catch((error: unknown) => String(error));
    expect(reason).toContain('A comprehension set already exists');
  });

  test('writes a project-local set beside the skill package when no central manifest exists', async () => {
    const memory = memoryFileSystem({ '/r/skills/demo/SKILL.md': DEMO_SKILL });
    const out: string[] = [];
    await runComprehension(
      ['comprehension', '/r', 'skills/demo/SKILL.md', '--write'],
      (text) => out.push(text),
      asFileSystem(memory),
      usage,
    );
    const draft = JSON.parse(out[0] as string);
    expect(draft.setPath).toBe('skills/demo/evals/comprehension/SKILL.json');
    expect(draft.skillName).toBe('demo--SKILL');
    expect(memory.files.get('/r/skills/demo/evals/comprehension/SKILL.json')).toContain('"target"');
  });

  test('names a reference document set after its file stem', async () => {
    const memory = memoryFileSystem({
      '/r/corpus/skills/demo/manifest.json': '{}\n',
      '/r/skills/demo/references/lessons.md': DEMO_SKILL,
    });
    const out: string[] = [];
    await runComprehension(
      ['comprehension', '/r', 'skills/demo/references/lessons.md'],
      (text) => out.push(text),
      asFileSystem(memory),
      usage,
    );
    const draft = JSON.parse(out[0] as string);
    expect(draft.setPath).toBe('corpus/skills/demo/comprehension/references-lessons.json');
    expect(draft.skillName).toBe('demo--references-lessons');
    expect(
      JSON.parse(memory.files.get('/r/corpus/skills/demo/comprehension/SKILL.json') ?? 'null'),
    ).toBe(null);
  });

  test('previews without writing and rejects an unsupported path', async () => {
    const memory = memoryFileSystem({ '/r/skills/demo/SKILL.md': DEMO_SKILL });
    const out: string[] = [];
    await runComprehension(
      ['comprehension', '/r', 'skills/demo/SKILL.md'],
      (text) => out.push(text),
      asFileSystem(memory),
      usage,
    );
    expect(JSON.parse(out[0] as string).status).toBe('drafted');
    expect(memory.files.has('/r/corpus/skills/demo/comprehension/SKILL.json')).toBe(false);
    expect(
      runComprehension(['comprehension', '/r', 'AGENTS.md'], () => {}, asFileSystem(memory), usage),
    ).rejects.toThrow('usage text');
    expect(
      runComprehension(
        ['comprehension', 'r', 'skills/demo/SKILL.md'],
        () => {},
        asFileSystem(memory),
        usage,
      ),
    ).rejects.toThrow('usage text');
  });
});
