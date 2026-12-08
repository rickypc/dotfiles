import { expect, test } from 'bun:test';
import { run } from '../../../../../scripts/loom/skill-manager/index.js';
import type { FileSystem } from '../../../../../utils/filesystem.js';
import { memoryFileSystem } from '../../../../utils/skill-manager/maintenance-fixture.js';

const system = (files: Record<string, string>): FileSystem =>
  ({
    ...memoryFileSystem(files).fileSystem,
    mkdir: async () => undefined,
    rm: async () => undefined,
  }) as FileSystem;

test('routes balance and register', async () => {
  const out: string[] = [];
  const read = async (): Promise<string> => '';
  await run(['balance', '/r'], read, (text) => out.push(text), system({}));
  expect(JSON.parse(out[0] as string)).toEqual({ changed: [], written: false });
  await expect(
    run(['register', '/r', 'skills/demo/SKILL.md'], read, (text) => out.push(text), system({})),
  ).rejects.toThrow('Register takes');
});
