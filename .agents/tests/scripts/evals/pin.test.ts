import { describe, expect, mock, test } from 'bun:test';
import { pinBody, renderPin } from '../../../scripts/evals/pin.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';

const SPECS: Readonly<Record<string, string>> = {
  '/agents/templates/loom/compress.md': '---\nspec-version: v4\n---\n\nCompress.\n',
  '/agents/templates/loom/deslop.md': '---\nspec-version: v1\n---\n\nDeslop.\n',
  '/agents/templates/loom/matrix.md': '---\nspec-version: v2\n---\n\nMatrix.\n',
};

const fileSystemFor = async (written: Record<string, string> = {}) => {
  const files: Record<string, string> = { ...SPECS };
  const exists = mock(async (path: string) => path in files || path in written);
  const readFile = mock(async (path: string) => {
    const text = files[path] ?? written[path];
    if (text === undefined) {
      throw new Error(`no file ${path}`);
    }
    return text;
  });
  const writeFile = mock(async (path: string, text: string) => {
    written[path] = text;
    files[path] = text;
  });
  return {
    exists,
    fileSystem: {
      exists,
      mkdir: async () => undefined,
      readFile,
      rm: async () => undefined,
      writeFile,
    },
    written,
  };
};

const hashOf = async (text: string): Promise<string> =>
  new Bun.CryptoHasher('sha256').update(text).digest('hex');

const makeContext = () => {
  const out: string[] = [];
  const err: string[] = [];
  const context: CliContext = {
    listDirectory: async (directory: string) =>
      directory === '/agents' || directory === '/other'
        ? [
            { isDirectory: true, name: 'evals' },
            { isDirectory: true, name: 'skills' },
          ]
        : [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => err.push(message),
  };
  return { context, err, out };
};

describe('renderPin', () => {
  const row = (sha: string) => ({
    channel: 'compress',
    path: 'templates/loom/compress.md',
    sha256: sha,
    specVersion: 'v4',
  });

  test('reports no drift', () => {
    expect(renderPin({ channelRows: [], drift: [], manifestPath: '/p', written: false })).toBe(
      'pin: no drift\n',
    );
  });

  test('reports the written manifest path', () => {
    expect(renderPin({ channelRows: [], drift: [], manifestPath: '/p', written: true })).toBe(
      'pin: wrote /p\n',
    );
  });

  test('reports every drift problem under a count', () => {
    expect(
      renderPin({
        channelRows: [row('a')],
        drift: ['first drift', 'second drift'],
        manifestPath: '/p',
        written: false,
      }),
    ).toBe(['pin: 2 drift problem(s)', 'first drift', 'second drift'].join('\n'));
  });
});

describe('the pin verb', () => {
  test('rejects a namespace other than templates with a usage exit', async () => {
    const { fileSystem } = await fileSystemFor();
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { pin: pinBody({ agentsRoot: '/agents', fileSystem }) },
        script: 'scripts/evals/index.ts',
        summary: 'Pin.',
      },
      ['pin', 'atoms', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.exitCode).toBe(2);
    expect(envelope.diagnostics[0]).toContain('loom pin accepts exactly the templates namespace.');
  });

  test('reports the drift problem when the manifest is missing', async () => {
    const { fileSystem } = await fileSystemFor();
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { pin: pinBody({ agentsRoot: '/agents', fileSystem }) },
        script: 'scripts/evals/index.ts',
        summary: 'Pin.',
      },
      ['pin', 'templates', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toBe('The channel manifest drifted from its templates.');
    expect(envelope.data.drift.length).toBeGreaterThan(0);
  });

  test('writes the manifest and reports no drift after the write', async () => {
    const { fileSystem, written } = await fileSystemFor();
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { pin: pinBody({ agentsRoot: '/agents', fileSystem }) },
        script: 'scripts/evals/index.ts',
        summary: 'Pin.',
      },
      ['pin', 'templates', '--write', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.exitCode).toBe(0);
    expect(envelope.data.written).toBe(true);
    expect(envelope.data.manifestPath).toBe('/agents/templates/loom/manifest.json');
    expect(Object.keys(written)).toEqual(['/agents/templates/loom/manifest.json']);
  });

  test('reports a sha drift between the manifest and a template', async () => {
    const template = SPECS['/agents/templates/loom/compress.md'] ?? '';
    const manifest = JSON.stringify({
      channels: {
        compress: {
          path: 'templates/loom/compress.md',
          sha256: await hashOf('stale'),
          specVersion: 'v4',
        },
        deslop: {
          path: 'templates/loom/deslop.md',
          sha256: await hashOf(SPECS['/agents/templates/loom/deslop.md'] ?? ''),
          specVersion: 'v1',
        },
        matrix: {
          path: 'templates/loom/matrix.md',
          sha256: await hashOf(SPECS['/agents/templates/loom/matrix.md'] ?? ''),
          specVersion: 'v2',
        },
      },
      manifestVersion: 1,
    });
    const { fileSystem } = await fileSystemFor({
      '/agents/templates/loom/manifest.json': manifest,
    });
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { pin: pinBody({ agentsRoot: '/agents', fileSystem }) },
        script: 'scripts/evals/index.ts',
        summary: 'Pin.',
      },
      ['pin', 'templates', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.exitCode).toBe(1);
    expect(
      envelope.data.drift.some((entry: string) => entry.includes('compress manifest sha256')),
    ).toBe(true);
    expect(envelope.data.drift.some((entry: string) => entry.includes(template.slice(0, 5)))).toBe(
      false,
    );
  });

  test('uses the --agents-root override for path resolution', async () => {
    const { fileSystem } = await fileSystemFor();
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: {
          pin: pinBody({
            agentsRoot: '/agents',
            fileSystem: {
              ...fileSystem,
              readFile: async (path: string) =>
                path.startsWith('/other/')
                  ? (SPECS[path.replace('/other/', '/agents/')] ?? '')
                  : fileSystem.readFile(path),
            } as typeof fileSystem,
          }),
        },
        script: 'scripts/evals/index.ts',
        summary: 'Pin.',
      },
      ['pin', 'templates', '--agents-root', '/other', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data.manifestPath).toBe('/other/templates/loom/manifest.json');
    expect(envelope.data.drift[0]).toContain('/other/templates/loom/manifest.json');
  });
});
