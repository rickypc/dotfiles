import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { formatJson } from '../../../utils/json-format.js';
import { registerDocuments } from '../../../utils/skill-manager/register.js';
import { memoryFileSystem } from './maintenance-fixture.js';

const ROOT = '/r';
const DOC = 'skills/demo/references/extra.md';
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

const skillEntries = {
  atoms: ['corpus/skills/demo/atoms/SKILL.md'],
  comprehension: [
    {
      queryCount: 1,
      queryIds: ['train-01'],
      setPath: 'corpus/skills/demo/comprehension/SKILL.json',
      sourcePath: 'skills/demo/SKILL.md',
    },
  ],
  receipts: [
    {
      path: 'corpus/skills/demo/receipts/SKILL.json',
      setPath: 'corpus/skills/demo/comprehension/SKILL.json',
      sourcePath: 'skills/demo/SKILL.md',
    },
  ],
};

const manifests = (): Record<string, string> => ({
  [`${ROOT}/corpus/manifest.json`]: formatJson({
    keep: { gone: null, note: [{ other: 1 }] },
    nested: [{ deep: [{ path: 'skills/demo/SKILL.md' }] }],
    owners: [{ artifacts: skillEntries, sourcePaths: ['skills/demo/SKILL.md'] }],
  }),
  [`${ROOT}/corpus/skills/demo/manifest.json`]: formatJson({
    artifacts: skillEntries,
    sources: [
      { sha256: 'old', sourcePath: 'skills/demo/SKILL.md' },
      { sha256: 'old', sourcePath: 'skills/demo/SKILL.md' },
    ],
  }),
});

const files = (): Record<string, string> => ({
  ...manifests(),
  [`${ROOT}/${DOC}`]: '# Extra\n',
  [`${ROOT}/corpus/skills/demo/comprehension/references-extra.json`]: JSON.stringify({
    queries: [{ id: 'train-01' }, { id: 'train-02' }],
  }),
  [`${ROOT}/skills/demo/SKILL.md`]: '# Demo\n',
});

describe('registerDocuments', () => {
  test('previews without writing', async () => {
    const memory = memoryFileSystem(files());
    const report = await registerDocuments(memory.fileSystem, ROOT, [DOC], { write: false });
    expect(report).toEqual({
      documents: [DOC],
      manifests: ['corpus/manifest.json', 'corpus/skills/demo/manifest.json'],
      written: false,
    });
    expect(memory.files.get(`${ROOT}/corpus/skills/demo/manifest.json`)).toBe(
      files()[`${ROOT}/corpus/skills/demo/manifest.json`] as string,
    );
  });

  test('clones the skill entries for the reference and refreshes derived values', async () => {
    const memory = memoryFileSystem(files());
    await registerDocuments(memory.fileSystem, ROOT, [DOC], { write: true });
    const owner = JSON.parse(
      memory.files.get(`${ROOT}/corpus/skills/demo/manifest.json`) as string,
    );
    expect(owner.artifacts.atoms).toEqual([
      'corpus/skills/demo/atoms/SKILL.md',
      'corpus/skills/demo/atoms/references-extra.md',
    ]);
    expect(owner.artifacts.comprehension[1]).toEqual({
      queryCount: 2,
      queryIds: ['train-01', 'train-02'],
      setPath: 'corpus/skills/demo/comprehension/references-extra.json',
      sourcePath: DOC,
    });
    expect(owner.artifacts.receipts[1].path).toBe(
      'corpus/skills/demo/receipts/references--extra.json',
    );
    expect(owner.sources).toEqual([
      { sha256: sha('# Demo\n'), sourcePath: 'skills/demo/SKILL.md' },
      { sha256: sha('# Extra\n'), sourcePath: DOC },
    ]);
    const root = JSON.parse(memory.files.get(`${ROOT}/corpus/manifest.json`) as string);
    expect(root.owners[0].sourcePaths).toEqual(['skills/demo/SKILL.md', DOC]);
    expect(root.nested[0].deep).toEqual([{ path: 'skills/demo/SKILL.md' }, { path: DOC }]);
  });

  test('is idempotent', async () => {
    const memory = memoryFileSystem(files());
    await registerDocuments(memory.fileSystem, ROOT, [DOC], { write: true });
    const once = new Map(memory.files);
    await registerDocuments(memory.fileSystem, ROOT, [DOC], { write: true });
    for (const [path, text] of once) {
      expect([path, memory.files.get(path)]).toEqual([path, text]);
    }
  });

  test('keeps a hash or query list whose file is missing', async () => {
    const memory = memoryFileSystem(files());
    memory.files.delete(`${ROOT}/skills/demo/SKILL.md`);
    memory.files.delete(`${ROOT}/corpus/skills/demo/comprehension/SKILL.json`);
    await registerDocuments(memory.fileSystem, ROOT, [DOC], { write: true });
    const owner = JSON.parse(
      memory.files.get(`${ROOT}/corpus/skills/demo/manifest.json`) as string,
    );
    expect(owner.sources[0].sha256).toBe('old');
    expect(owner.artifacts.comprehension[0].queryIds).toEqual(['train-01']);
  });

  test('rejects a path that is not a skill reference', async () => {
    const memory = memoryFileSystem(files());
    expect(
      registerDocuments(memory.fileSystem, ROOT, ['skills/demo/SKILL.md'], { write: true }),
    ).rejects.toThrow('Register takes skills/<skill>/references/<name>.md paths');
  });

  test('requires the document and its comprehension set', async () => {
    const memory = memoryFileSystem(files());
    memory.files.delete(`${ROOT}/corpus/skills/demo/comprehension/references-extra.json`);
    expect(registerDocuments(memory.fileSystem, ROOT, [DOC], { write: true })).rejects.toThrow(
      'Register needs corpus/skills/demo/comprehension/references-extra.json',
    );
  });
});
