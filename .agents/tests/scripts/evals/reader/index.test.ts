import { describe, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import * as realOs from 'node:os';
import path from 'node:path';
import realTls from 'node:tls';
import type {
  LocalFile,
  ModelHandle,
  ReaderDependencies,
} from '../../../../scripts/evals/reader/index.js';
import { withConfig } from '../../../helper/model-config.js';

const fsMkdir = mock(async () => undefined);
const fsRename = mock(async () => undefined);
const fsSymlink = mock(async () => undefined);
const fakeGpu = { requestAdapter: mock(async () => ({})) };
const webgpuCreate = mock(() => fakeGpu);

mock.module('node:fs/promises', () => ({
  ...realFsPromises,
  mkdir: fsMkdir,
  rename: fsRename,
  symlink: fsSymlink,
}));
mock.module('node:os', () => ({ ...realOs, homedir: mock(() => '/home/reader') }));
mock.module('node:path', () => ({ default: path }));
const getCACertificates = mock((kind: string) => [`${kind}-cert`]);
mock.module('node:tls', () => ({
  ...realTls,
  default: { ...realTls, getCACertificates },
}));
mock.module('webgpu', () => ({ create: webgpuCreate, globals: { GPUBufferUsage: 'usage' } }));

const { EXIT_CODES, PLAN_FILE, MODEL_ID, MODEL_REVISION, ensureCache, installGpu } = await import(
  '../../../../scripts/evals/reader/index.js'
);
const { VENDORED_BUNDLE_SHA256 } = await import(
  '../../../../scripts/evals/reader/vendor-bundle.js'
);

const MODEL_SHA = MODEL_REVISION;
const LFS_OID = 'a'.repeat(64);
const CONFIG_OID = 'b'.repeat(40);
const CACHE = '/cache/hub';

interface FakeFile {
  readonly hash: string;
  readonly size: number;
}

interface Harness {
  readonly deps: ReaderDependencies;
  readonly downloads: string[];
  readonly files: Map<string, FakeFile>;
  readonly logs: string[];
  readonly renames: string[];
  readonly symlinks: string[];
  readonly writes: Map<string, string>;
}

const BUNDLE = JSON.stringify({
  document: 'Rule one.',
  instructions: 'Output one exact answer line.',
  prompts: [
    { query: 'Q1?\nA) alpha\nB) beta\nC) gamma\nD) delta', query_id: 'q1', run: 1 },
    { query: 'Q1?\nA) alpha\nB) beta\nC) gamma\nD) delta', query_id: 'q1', run: 2 },
    { query: 'Q2?\nA) alpha\nB) beta\nC) gamma\nD) delta', query_id: 'q2', run: 1 },
  ],
});

const json = (value: unknown): Response => Response.json(value);

const modelTree = [
  { oid: CONFIG_OID, path: 'config.json', size: 5, type: 'file' },
  { lfs: { oid: LFS_OID }, oid: 'x'.repeat(40), path: 'model.safetensors', size: 10, type: 'file' },
  { oid: 'd'.repeat(40), path: '.gitattributes', size: 1, type: 'file' },
  { oid: 'e'.repeat(40), path: 'nested', size: 0, type: 'directory' },
];
const hubFetch = (overrides: Record<string, () => Response | Promise<Response>> = {}) =>
  mock(async (input: URL | RequestInfo) => {
    const url = String(input);
    const override = Object.entries(overrides).find(([fragment]) => url.includes(fragment));
    if (override) {
      return override[1]();
    }
    if (url.includes(`/api/models/${MODEL_ID}/tree/${MODEL_SHA}`)) {
      return json(modelTree);
    }
    return new Response('payload');
  });

const sizes: Record<string, FakeFile> = {
  config: { hash: CONFIG_OID, size: 5 },
  model: { hash: LFS_OID, size: 10 },
};

const downloadedFor = (target: string): FakeFile => {
  if (target.includes(LFS_OID)) {
    return sizes.model;
  }
  return sizes.config;
};

const fakeModel = (replies: readonly string[]): ModelHandle => {
  let index = 0;
  return {
    dispose: mock(),
    encodePrompt: () => [1, 2, 3],
    generate: () => {
      const reply = replies[index++ % replies.length] ?? '';
      return (async function* () {
        yield { text: reply.slice(0, 1) };
        yield { text: reply };
      })();
    },
    warmup: mock(async () => undefined),
  };
};

const makeHarness = (
  options: {
    readonly cached?: Record<string, FakeFile>;
    readonly corruptDownload?: boolean;
    readonly fetcher?: ReaderDependencies['fetch'];
    readonly model?: ModelHandle;
  } = {},
): Harness => {
  const files = new Map<string, FakeFile>(Object.entries(options.cached ?? {}));
  const downloads: string[] = [];
  const logs: string[] = [];
  const renames: string[] = [];
  const symlinks: string[] = [];
  const writes = new Map<string, string>();
  const deps: ReaderDependencies = {
    assignGlobals: mock(),
    env: { HF_HOME: '/cache' },
    exists: mock(async (target: string) => files.has(target) || writes.has(target)),
    fetch: options.fetcher ?? hubFetch(),
    freeMemory: () => 38654705664,
    hashFile: mock(async (target: string) => files.get(target)?.hash ?? 'missing'),
    hashText: mock(() => VENDORED_BUNDLE_SHA256),
    home: '/home/reader',
    importSource: mock(async () => ({
      Gemma4Mobile: { load: mock(async () => options.model ?? fakeModel(['B'])) },
    })),
    importWebgpu: mock(async () => ({ create: () => fakeGpu, globals: {} })),
    installNavigatorGpu: mock(),
    log: (message: string) => {
      logs.push(message);
    },
    mkdir: mock(async () => undefined),
    now: mock(() => 0),
    openLocalFile: mock(
      async (target: string): Promise<LocalFile | undefined> =>
        files.has(target)
          ? { body: () => 'body', size: files.get(target)?.size ?? 0 }
          : target.endsWith('model.safetensors')
            ? { body: () => 'body', size: 10 }
            : undefined,
    ),
    readText: mock(withConfig((target) => writes.get(target) ?? BUNDLE)),
    readVendoredBundle: mock(async () => 'vendored source'),
    rename: mock(async (from: string, to: string) => {
      renames.push(`${from}>${to}`);
      files.set(to, files.get(from) ?? { hash: '', size: 0 });
    }),
    symlink: mock(async (target: string, link: string) => {
      symlinks.push(`${link}->${target}`);
    }),
    writeBody: mock(async (target: string) => {
      downloads.push(target);
      files.set(
        target,
        options.corruptDownload ? { hash: 'wrong', size: 1 } : downloadedFor(target),
      );
    }),
    writeText: mock(async (target: string, content: string) => {
      writes.set(target, content);
    }),
  };
  return { deps, downloads, files, logs, renames, symlinks, writes };
};

const modelBlob = `${CACHE}/models--${MODEL_ID.replace('/', '--')}/blobs/${LFS_OID}`;
const configBlob = `${CACHE}/models--${MODEL_ID.replace('/', '--')}/blobs/${CONFIG_OID}`;

describe('ensureCache', () => {
  test('first run downloads every blob once, verifies it, renames it, and links the snapshot', async () => {
    const harness = makeHarness();
    const result = await ensureCache(harness.deps);

    expect(harness.downloads.sort()).toEqual(
      [configBlob, modelBlob].map((blob) => `${blob}.incomplete`).sort(),
    );
    expect(harness.renames).toHaveLength(2);
    expect(harness.symlinks).toHaveLength(2);
    expect(harness.symlinks.some((link) => link.endsWith(`->../../blobs/${LFS_OID}`))).toBe(true);
    expect(result.provenance).toEqual({
      blobs: [`config.json:${CONFIG_OID}`, `model.safetensors:${LFS_OID}`],
      bundleSha256: VENDORED_BUNDLE_SHA256,
      modelRevision: MODEL_SHA,
    });
    expect(result.snapshotDir).toContain(`snapshots/${MODEL_SHA}`);
    expect(harness.writes.get(`${CACHE}/models--${MODEL_ID.replace('/', '--')}/refs/main`)).toBe(
      MODEL_SHA,
    );
    expect(
      harness.writes.get(`${CACHE}/models--${MODEL_ID.replace('/', '--')}/${PLAN_FILE}`),
    ).toContain(MODEL_SHA);
  });
});

describe('ensureCache plan manifest, cache hits, and integrity', () => {
  const manifest = `${CACHE}/models--${MODEL_ID.replace('/', '--')}/${PLAN_FILE}`;

  test('a recorded plan is reused with no network call at all', async () => {
    const first = makeHarness();
    await ensureCache(first.deps);
    const second = makeHarness({
      cached: { ...Object.fromEntries(first.files) },
      fetcher: mock(async () => {
        throw new Error('offline');
      }),
    });
    for (const [target, content] of first.writes) {
      second.writes.set(target, content);
    }
    const result = await ensureCache(second.deps);

    expect(second.deps.fetch).not.toHaveBeenCalled();
    expect(result.provenance.modelRevision).toBe(MODEL_SHA);
    expect(second.downloads).toEqual([]);
  });

  test.each(['{not json', '{"sha":1,"files":[]}', '{"sha":"x"}'])(
    'an unreadable plan %p is ignored and fetched again',
    async (content) => {
      const harness = makeHarness();
      harness.writes.set(manifest, content);
      const result = await ensureCache(harness.deps);

      expect(result.provenance.modelRevision).toBe(MODEL_SHA);
      expect(harness.logs.some((line) => line.includes('unreadable'))).toBe(true);
      expect(harness.writes.get(manifest)).toContain(MODEL_SHA);
    },
  );

  test('second run is a cache hit: nothing is downloaded or renamed', async () => {
    const harness = makeHarness({
      cached: { [configBlob]: sizes.config, [modelBlob]: sizes.model },
    });
    await ensureCache(harness.deps);

    expect(harness.downloads).toEqual([]);
    expect(harness.renames).toEqual([]);
    expect(harness.deps.fetch).toHaveBeenCalledTimes(1);
  });

  test('an existing snapshot link is left in place', async () => {
    const harness = makeHarness({
      cached: { [configBlob]: sizes.config, [modelBlob]: sizes.model },
    });
    const snapshotConfig = `${CACHE}/models--${MODEL_ID.replace('/', '--')}/snapshots/${MODEL_SHA}/config.json`;
    harness.files.set(snapshotConfig, sizes.config);
    await ensureCache(harness.deps);

    expect(harness.symlinks.some((link) => link.startsWith(snapshotConfig))).toBe(false);
  });

  test('a cached blob with the wrong hash exits 3 without a download', async () => {
    const harness = makeHarness({ cached: { [modelBlob]: { hash: 'bad', size: 10 } } });

    expect(ensureCache(harness.deps)).rejects.toMatchObject({
      exitCode: EXIT_CODES.integrity,
      message: expect.stringContaining('model.safetensors'),
    });
    expect(harness.downloads.some((target) => target.includes(LFS_OID))).toBe(false);
  });

  test('a cached blob with the wrong size exits 3', async () => {
    const harness = makeHarness({ cached: { [modelBlob]: { hash: LFS_OID, size: 3 } } });

    expect(ensureCache(harness.deps)).rejects.toMatchObject({
      exitCode: EXIT_CODES.integrity,
    });
  });

  test('a corrupt download exits 3, keeps the partial file, and is never renamed', async () => {
    const harness = makeHarness({ corruptDownload: true });

    expect(ensureCache(harness.deps)).rejects.toMatchObject({
      exitCode: EXIT_CODES.integrity,
      message: expect.stringContaining('Downloaded'),
    });
    expect(harness.files.has(`${configBlob}.incomplete`)).toBe(true);
    expect(harness.renames).toEqual([]);
  });

  test('a certificate failure on the API names NODE_EXTRA_CA_CERTS and the host only', async () => {
    const harness = makeHarness({
      fetcher: mock(async () => {
        throw new Error('unable to verify the first certificate');
      }),
    });

    expect(ensureCache(harness.deps)).rejects.toMatchObject({
      exitCode: EXIT_CODES.failure,
      message: expect.stringContaining('NODE_EXTRA_CA_CERTS'),
    });
  });

  test('a non-success API status is reported with the host and status', async () => {
    const harness = makeHarness({
      fetcher: hubFetch({ [`/api/models/${MODEL_ID}`]: () => new Response('no', { status: 503 }) }),
    });

    expect(ensureCache(harness.deps)).rejects.toThrow('huggingface.co failed with status 503');
  });

  test('a failing download request maps the network error', async () => {
    const harness = makeHarness({
      fetcher: hubFetch({
        '/resolve/': () => {
          throw new Error('socket closed');
        },
      }),
    });

    expect(ensureCache(harness.deps)).rejects.toThrow('Network failure reaching huggingface.co');
    expect(harness.downloads).toEqual([]);
  });

  test('a non-success download status is reported', async () => {
    const harness = makeHarness({
      fetcher: hubFetch({ '/resolve/': () => new Response('gone', { status: 404 }) }),
    });

    expect(ensureCache(harness.deps)).rejects.toThrow(
      'Download from huggingface.co failed with status 404',
    );
  });
});

describe('installGpu', () => {
  test('installs the globals and the navigator entry point when an adapter exists', async () => {
    const harness = makeHarness();
    await installGpu(harness.deps);

    expect(harness.deps.assignGlobals).toHaveBeenCalledTimes(1);
    expect(harness.deps.installNavigatorGpu).toHaveBeenCalledTimes(1);
  });

  test('a missing package exits 4 with the exact add command', async () => {
    const harness = makeHarness();
    const deps = {
      ...harness.deps,
      importWebgpu: mock(async () => {
        throw new Error('Cannot find package');
      }),
    };

    expect(installGpu(deps)).rejects.toMatchObject({
      exitCode: EXIT_CODES.missingDependency,
      message: expect.stringContaining('bun add webgpu'),
    });
    expect(harness.deps.installNavigatorGpu).not.toHaveBeenCalled();
  });

  test.each([
    ['a null adapter', async () => null],
    [
      'a rejected adapter request',
      async () => {
        throw new Error('no device');
      },
    ],
  ])('%s exits 2 and names the sandbox remedy', async (_label, requestAdapter) => {
    const harness = makeHarness();
    const deps = {
      ...harness.deps,
      importWebgpu: mock(async () => ({ create: () => ({ requestAdapter }), globals: {} })),
    };

    expect(installGpu(deps)).rejects.toMatchObject({
      exitCode: EXIT_CODES.noAdapter,
      message: expect.stringContaining('outside the sandbox'),
    });
    expect(harness.deps.installNavigatorGpu).not.toHaveBeenCalled();
  });
});
