import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realFsPromises from 'node:fs/promises';
import * as realOs from 'node:os';
import path from 'node:path';

const realProcess = await import('../../../../../utils/process.js');
const realObjectiveReader = await import('../../../../../scripts/evals/reader/index.js');

const fsReaddir = mock(async () => [] as unknown[]);
const fsMkdtemp = mock(async (prefix: string) => `${prefix}abc123`);
const fsReadFile = mock(async (file: string) => `content of ${file}`);
const fsMkdir = mock(async () => undefined);
const fsWriteFile = mock(async () => undefined);
const osHome = mock(() => '/test-home');
const osTempDir = mock(() => '/os-temp');

mock.module('node:fs/promises', () => ({
  ...realFsPromises,
  mkdir: fsMkdir,
  mkdtemp: fsMkdtemp,
  readdir: fsReaddir,
  readFile: fsReadFile,
  writeFile: fsWriteFile,
}));
mock.module('node:os', () => ({ ...realOs, homedir: osHome, tmpdir: osTempDir }));
mock.module('node:path', () => ({ default: path }));
mock.module('node:crypto', () => realCrypto);
mock.module('@huggingface/tokenizers', () => ({
  Tokenizer: class {
    readonly encode: (text: string) => { ids: string[] };

    constructor() {
      this.encode = (text) => ({ ids: text.split(' ') });
    }
  },
}));
mock.module('../utils/process.js', () => realProcess);
mock.module('./runtime.js', () => realObjectiveReader);

const { defaultDependencies } = await import('../../../../../scripts/evals/gate/index.js');

describe('defaultDependencies', () => {
  test('wires the process boundaries to node primitives', async () => {
    const deps = defaultDependencies('/custom-root');
    fsReaddir.mockImplementationOnce(async () => [
      { isDirectory: () => true, name: 'dir' },
      { isDirectory: () => false, name: 'file.md' },
    ]);

    expect(deps.agentsRoot).toBe('/custom-root');
    expect(await deps.listDirectory('/x')).toEqual([
      { isDirectory: true, name: 'dir' },
      { isDirectory: false, name: 'file.md' },
    ]);
    expect(await deps.makeTempDir()).toBe('/os-temp/instruction-gate-abc123');
    expect(await deps.readText('/f')).toBe('content of /f');
    fsReadFile.mockImplementationOnce(async () => {
      throw new Error('ENOENT');
    });
    expect(await deps.readText('/missing')).toBeUndefined();
    expect(deps.sha256('abc')).toBe(realCrypto.createHash('sha256').update('abc').digest('hex'));
    await deps.writeText('/out/dir/file.json', 'data');
    expect(fsMkdir).toHaveBeenCalledWith('/out/dir', { recursive: true });
    expect(fsWriteFile).toHaveBeenCalledWith('/out/dir/file.json', 'data', 'utf8');
  });

  test('loads the pinned Gemma tokenizer from the Hugging Face cache', async () => {
    const reads: string[] = [];
    fsReadFile.mockImplementation(async (file: string) => {
      reads.push(file);
      if (file.includes('missing-cache')) {
        throw new Error('ENOENT');
      }
      return '{}';
    });
    try {
      const counter = await defaultDependencies().tokenCounter?.();

      expect(typeof counter).toBe('function');
      expect((counter as (text: string) => number)('a b c')).toBe(3);
      expect(reads.every((file) => file.startsWith('/test-home/.cache/huggingface/hub/'))).toBe(
        true,
      );
      expect(reads.every((file) => file.includes(realObjectiveReader.MODEL_REVISION))).toBe(true);
      process.env.HF_HOME = '/missing-cache';
      expect(await defaultDependencies().tokenCounter?.()).toContain('tokenizer files are missing');
    } finally {
      delete process.env.HF_HOME;
      fsReadFile.mockImplementation(async (file: string) => `content of ${file}`);
    }
  });

  test('writes output to standard out and defaults the root next to the scripts', () => {
    const writeSpy = mock(() => true);
    const original = process.stdout.write;
    process.stdout.write = writeSpy as unknown as typeof process.stdout.write;
    try {
      const deps = defaultDependencies();
      deps.write('hello');
      expect(typeof deps.agentsRoot).toBe('string');
      expect(deps.now()).toBeInstanceOf(Date);
    } finally {
      process.stdout.write = original;
    }

    expect(writeSpy).toHaveBeenCalledWith('hello');
  });
});
