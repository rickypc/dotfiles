import { describe, expect, mock, test } from 'bun:test';

import * as realPath from 'node:path';
import type {
  ChannelId,
  ChannelManifest,
} from '../../../../../scripts/evals/engine/channels/spec-loader.js';
import * as realSeal from '../../../../../scripts/evals/engine/seal.js';
import { sha256Hex } from '../../../../../scripts/evals/engine/seal.js';
import type { FileSystem } from '../../../../../utils/filesystem.js';
import * as realFilesystem from '../../../../../utils/filesystem.js';

interface MemoryFileSystemHarness {
  readonly directories: readonly string[];
  readonly fileSystem: FileSystem;
  readonly files: Map<string, string>;
}

// Every module the loader imports is registered; the file system itself is injected per
// test as an in-memory double so nothing on disk is read or written.
const repoRoot = `${import.meta.dir}/../../../..`;

mock.module('node:path', () => realPath);
mock.module(`${repoRoot}/utils/filesystem.js`, () => realFilesystem);
mock.module(`${repoRoot}/scripts/evals/engine/seal.js`, () => realSeal);

const {
  CHANNEL_DIRECTORY,
  CHANNEL_IDS,
  MANIFEST_VERSION,
  TEMPLATES_DIRECTORY,
  channelManifestDrift,
  isChannelId,
  manifestPathFor,
  readChannelManifest,
  readChannelSpec,
  relativeTemplatePathFor,
  templatePathFor,
  templatesRootFor,
  writeChannelManifest,
} = await import('../../../../../scripts/evals/engine/channels/spec-loader.js');

const agentsRoot = '/agents';
const templateTexts: Readonly<Record<ChannelId, string>> = {
  compress: '---\nspec-version: v4\n---\ncompress body\n',
  deslop: '---\nspec-version: v1\n---\ndeslop body\n',
  matrix: 'matrix body\n',
};

const manifestFor = (overrides: Partial<ChannelManifest> = {}): ChannelManifest => ({
  channels: {
    compress: {
      path: relativeTemplatePathFor('compress'),
      sha256: sha256Hex(templateTexts.compress),
      specVersion: 'v4',
    },
    deslop: {
      path: relativeTemplatePathFor('deslop'),
      sha256: sha256Hex(templateTexts.deslop),
      specVersion: 'v1',
    },
    matrix: {
      path: relativeTemplatePathFor('matrix'),
      sha256: sha256Hex(templateTexts.matrix),
      specVersion: 'matrix',
    },
  },
  manifestVersion: MANIFEST_VERSION,
  ...overrides,
});

const memoryFileSystemFor = (
  entries: Readonly<Record<string, string>> = {},
): MemoryFileSystemHarness => {
  const files = new Map<string, string>(Object.entries(entries));
  const directories: string[] = [];
  const fileSystem: FileSystem = {
    exists: async (path) => files.has(path),
    mkdir: async (path) => {
      directories.push(path);
      return path;
    },
    readdir: async (path) =>
      [...files.keys()]
        .filter((file) => file.startsWith(`${path}/`))
        .filter((file) => !file.slice(path.length + 1).includes('/'))
        .map((file) => ({ isDirectory: () => false, name: file.slice(path.length + 1) })),
    readFile: async (path) => {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      }
      return content;
    },
    rm: async (path) => {
      files.delete(path);
    },
    writeFile: async (path, content) => {
      files.set(path, content);
    },
  };
  return { directories, fileSystem, files };
};

const templateFilesFor = (root: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    CHANNEL_IDS.map((channel) => [templatePathFor(root, channel), templateTexts[channel]]),
  );

describe('channel identities and paths', () => {
  test('declares the three channel ids and their directories', () => {
    expect(CHANNEL_IDS).toEqual(['compress', 'deslop', 'matrix']);
    expect(CHANNEL_DIRECTORY).toBe('loom');
    expect(TEMPLATES_DIRECTORY).toBe('templates');
    expect(MANIFEST_VERSION).toBe(1);
  });

  test('recognizes every channel id and rejects anything else', () => {
    for (const channel of CHANNEL_IDS) {
      expect(isChannelId(channel)).toBe(true);
    }
    expect(isChannelId('compress ')).toBe(false);
    expect(isChannelId('')).toBe(false);
  });

  test('records repository-relative template paths so one manifest serves every checkout', () => {
    expect(relativeTemplatePathFor('compress')).toBe('templates/loom/compress.md');
    expect(relativeTemplatePathFor('matrix')).toBe('templates/loom/matrix.md');
  });

  test('resolves the template root, manifest, and template paths from the agents root', () => {
    expect(templatesRootFor(agentsRoot)).toBe(`${agentsRoot}/templates/loom`);
    expect(manifestPathFor(agentsRoot)).toBe(`${agentsRoot}/templates/loom/manifest.json`);
    expect(templatePathFor(agentsRoot, 'deslop')).toBe(`${agentsRoot}/templates/loom/deslop.md`);
  });
});

describe('readChannelManifest', () => {
  test('reports a missing manifest as a string problem', async () => {
    const { fileSystem } = memoryFileSystemFor();

    expect(await readChannelManifest(fileSystem, agentsRoot)).toBe(
      `${manifestPathFor(agentsRoot)} is missing; run the engine's templates hash verb to write it.`,
    );
  });

  test('reports an unparseable manifest as a string problem', async () => {
    const { fileSystem } = memoryFileSystemFor({
      [manifestPathFor(agentsRoot)]: 'not json',
    });

    expect(await readChannelManifest(fileSystem, agentsRoot)).toBe(
      `${manifestPathFor(agentsRoot)} is not valid JSON.`,
    );
  });

  test('reports a manifest that does not declare the current version and channels', async () => {
    const { fileSystem } = memoryFileSystemFor({
      [manifestPathFor(agentsRoot)]: JSON.stringify({ manifestVersion: 9 }),
    });

    expect(await readChannelManifest(fileSystem, agentsRoot)).toBe(
      `${manifestPathFor(agentsRoot)} does not declare manifest version ${MANIFEST_VERSION} with a channels map.`,
    );
  });

  test('reports a current manifest whose channels map is absent', async () => {
    const { fileSystem } = memoryFileSystemFor({
      [manifestPathFor(agentsRoot)]: JSON.stringify({ manifestVersion: MANIFEST_VERSION }),
    });

    expect(await readChannelManifest(fileSystem, agentsRoot)).toBe(
      `${manifestPathFor(agentsRoot)} does not declare manifest version ${MANIFEST_VERSION} with a channels map.`,
    );
  });

  test('returns the parsed manifest when it declares the current version and channels', async () => {
    const manifest = manifestFor();
    const { fileSystem } = memoryFileSystemFor({
      [manifestPathFor(agentsRoot)]: JSON.stringify(manifest),
    });

    expect(await readChannelManifest(fileSystem, agentsRoot)).toEqual(manifest);
  });
});

describe('readChannelSpec', () => {
  test('reads the template, its hash, and its frontmatter spec version', async () => {
    const { fileSystem } = memoryFileSystemFor(templateFilesFor(agentsRoot));

    expect(await readChannelSpec(fileSystem, agentsRoot, 'compress')).toEqual({
      channel: 'compress',
      path: templatePathFor(agentsRoot, 'compress'),
      sha256: sha256Hex(templateTexts.compress),
      specVersion: 'v4',
      text: templateTexts.compress,
    });
  });

  test('falls back to the channel name when the template has no spec version', async () => {
    const { fileSystem } = memoryFileSystemFor({
      ...templateFilesFor(agentsRoot),
      [templatePathFor(agentsRoot, 'compress')]: '---\nother: 1\n---\ncompress body\n',
    });

    const spec = await readChannelSpec(fileSystem, agentsRoot, 'compress');
    expect(spec.specVersion).toBe('compress');
  });

  test('falls back to the channel name when the template has no frontmatter', async () => {
    const { fileSystem } = memoryFileSystemFor(templateFilesFor(agentsRoot));

    expect((await readChannelSpec(fileSystem, agentsRoot, 'matrix')).specVersion).toBe('matrix');
  });

  test('trims the spec version it reads', async () => {
    const { fileSystem } = memoryFileSystemFor({
      ...templateFilesFor(agentsRoot),
      [templatePathFor(agentsRoot, 'deslop')]: '---\nspec-version:   v7   \n---\nbody\n',
    });

    expect((await readChannelSpec(fileSystem, agentsRoot, 'deslop')).specVersion).toBe('v7');
  });

  test('propagates the read failure when the template is missing', async () => {
    const { fileSystem } = memoryFileSystemFor();

    expect(readChannelSpec(fileSystem, agentsRoot, 'compress')).rejects.toThrow(
      'ENOENT: no such file or directory',
    );
  });
});

describe('channelManifestDrift', () => {
  test('reports the manifest problem when no manifest exists', async () => {
    const { fileSystem } = memoryFileSystemFor(templateFilesFor(agentsRoot));

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toEqual([
      `${manifestPathFor(agentsRoot)} is missing; run the engine's templates hash verb to write it.`,
    ]);
  });

  test('reports a channel the manifest does not declare', async () => {
    const manifest = manifestFor();
    const { channels, ...rest } = manifest;
    const { fileSystem } = memoryFileSystemFor({
      ...templateFilesFor(agentsRoot),
      [manifestPathFor(agentsRoot)]: JSON.stringify({
        ...rest,
        channels: { compress: channels.compress, matrix: channels.matrix },
      }),
    });

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toEqual([
      `${manifestPathFor(agentsRoot)} has no deslop entry.`,
    ]);
  });

  test('reports a template the manifest declares but the root does not hold', async () => {
    const { fileSystem } = memoryFileSystemFor({
      [templatePathFor(agentsRoot, 'compress')]: templateTexts.compress,
      [templatePathFor(agentsRoot, 'deslop')]: templateTexts.deslop,
      [manifestPathFor(agentsRoot)]: JSON.stringify(manifestFor()),
    });

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toEqual([
      `${templatePathFor(agentsRoot, 'matrix')} is missing.`,
    ]);
  });

  test('reports a template hash that no longer matches the manifest', async () => {
    const manifest = manifestFor();
    const { fileSystem } = memoryFileSystemFor({
      ...templateFilesFor(agentsRoot),
      [manifestPathFor(agentsRoot)]: JSON.stringify({
        ...manifest,
        channels: {
          ...manifest.channels,
          deslop: {
            ...manifest.channels.deslop,
            sha256: 'stale-hash',
          },
        },
      }),
    });

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toEqual([
      `deslop manifest sha256 stale-hash does not match the template ${sha256Hex(
        templateTexts.deslop,
      )}; run templates hash.`,
    ]);
  });

  test('reports a template spec version that no longer matches the manifest', async () => {
    const manifest = manifestFor();
    const { fileSystem } = memoryFileSystemFor({
      ...templateFilesFor(agentsRoot),
      [manifestPathFor(agentsRoot)]: JSON.stringify({
        ...manifest,
        channels: {
          ...manifest.channels,
          matrix: { ...manifest.channels.matrix, specVersion: 'v1' },
        },
      }),
    });

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toEqual([
      'matrix manifest spec version v1 does not match the template matrix; run templates hash.',
    ]);
  });

  test('reports the hash and the spec version of one drifted channel together', async () => {
    const manifest = manifestFor();
    const { fileSystem } = memoryFileSystemFor({
      ...templateFilesFor(agentsRoot),
      [manifestPathFor(agentsRoot)]: JSON.stringify({
        ...manifest,
        channels: {
          ...manifest.channels,
          deslop: { ...manifest.channels.deslop, sha256: 'stale-hash', specVersion: 'v0' },
        },
      }),
    });

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toHaveLength(2);
  });

  test('reports no drift once the manifest matches every template', async () => {
    const { fileSystem } = memoryFileSystemFor({
      ...templateFilesFor(agentsRoot),
      [manifestPathFor(agentsRoot)]: JSON.stringify(manifestFor()),
    });

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toEqual([]);
  });
});

describe('writeChannelManifest', () => {
  test('writes the manifest with relative paths and reports its own path', async () => {
    const { directories, fileSystem, files } = memoryFileSystemFor(templateFilesFor(agentsRoot));

    const { manifest, path } = await writeChannelManifest(fileSystem, agentsRoot);

    expect(path).toBe(manifestPathFor(agentsRoot));
    expect(manifest).toEqual(manifestFor());
    expect(files.get(manifestPathFor(agentsRoot))).toBe(`${JSON.stringify(manifest, null, 2)}\n`);
    expect(new Set(directories)).toEqual(new Set([templatesRootFor(agentsRoot)]));
  });

  test('leaves the templates without drift after the manifest is written', async () => {
    const { fileSystem } = memoryFileSystemFor(templateFilesFor(agentsRoot));

    await writeChannelManifest(fileSystem, agentsRoot);

    expect(await channelManifestDrift(fileSystem, agentsRoot)).toEqual([]);
  });
});
