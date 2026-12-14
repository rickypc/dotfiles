import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { command, createCommand } from '../../scripts/patch-file.js';
import type { CliContext } from '../../utils/cli/context.js';
import { runCommand } from '../../utils/cli/index.js';
import type { FileSystem } from '../../utils/filesystem.js';

/**
 * Behavior matrix for the patch-file CLI.
 *
 * The production change each group must catch: a command that writes on a failed edit, a command
 * that skips the read-back verification, a path outside the temporary boundary reaching the reader,
 * or a receipt whose verification block does not match what was actually written.
 */

const target = '/work/notes.txt';
const source = 'alpha\nbeta\ngamma\n';
const replaced = 'alpha\nBETA\ngamma\n';
const request = JSON.stringify({
  edits: [{ new: 'BETA', old: 'beta' }],
  file: target,
});

const makeContext = (): { context: CliContext; out: string[] } => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => out.push(message),
  };
  return { context, out };
};

const makeFileSystem = (
  files: Readonly<Record<string, string>>,
  sink?: { writes: string[] },
  ignoreWrites = false,
): FileSystem => {
  const store = new Map(Object.entries(files));
  return {
    exists: async (path) => store.has(path),
    mkdir: async () => undefined,
    readFile: async (path) => store.get(path) ?? '',
    rm: async () => undefined,
    writeFile: async (path, content) => {
      sink?.writes.push(`${path}\n${content}`);
      if (!ignoreWrites) {
        store.set(path, content);
      }
    },
  };
};

const run = async (
  args: readonly string[],
  fileSystem: FileSystem,
  requestBody = request,
): Promise<{ exit: number; out: string[] }> => {
  const dependencies = {
    fileSystem,
    readRequest: async () => requestBody,
    temporaryDirectory: tmpdir(),
  };
  const { context, out } = makeContext();
  const exit = await runCommand(createCommand(dependencies), args, context);
  return { exit, out };
};

describe('patch-file apply', () => {
  test('applies one edit, writes the file, and verifies the read-back', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({ [target]: source }, sink),
    );
    expect(exit).toBe(0);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual({
      created: false,
      edits: [
        {
          endLine: 2,
          newBytes: 4,
          occurrence: 1,
          occurrences: 1,
          oldBytes: 4,
          pass: 'exact',
          score: 1,
          startLine: 2,
        },
      ],
      file: target,
      status: 'applied',
      verification: { linesAfter: 4, linesBefore: 4, readBack: 'match' },
    });
    expect(sink.writes).toEqual([`${target}\n${replaced}`]);
  });

  test('accepts the explicit apply verb beside the default form', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      ['apply', `${tmpdir()}/request.json`],
      makeFileSystem({ [target]: source }, sink),
    );
    expect(exit).toBe(0);
    expect(sink.writes).toEqual([`${target}\n${replaced}`]);
    expect(JSON.parse(out[0] ?? '').command).toBe('scripts/patch-file.ts apply');
  });

  test('plans without writing under --dry-run', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`, '--dry-run'],
      makeFileSystem({ [target]: source }, sink),
    );
    expect(exit).toBe(0);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data.created).toBe(false);
    expect(envelope.data.status).toBe('planned');
    expect(envelope.data.verification.readBack).toBe('skipped');
    expect(sink.writes).toEqual([]);
  });

  test('refuses an ambiguous block and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const duplicated = 'dup\nalpha\ndup\n';
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({ [target]: duplicated }, sink),
      JSON.stringify({ edits: [{ new: 'x', old: 'dup' }], file: target }),
    );
    expect(exit).toBe(1);
    expect(JSON.parse(out[0] ?? '').diagnostics[0]).toContain('occurs 2 times on lines 1, 3');
    expect(sink.writes).toEqual([]);
  });

  test('applies a chosen occurrence named in the request', async () => {
    const sink = { writes: [] as string[] };
    const duplicated = 'dup\nalpha\ndup\n';
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({ [target]: duplicated }, sink),
      JSON.stringify({ edits: [{ new: 'x', occurrence: 2, old: 'dup' }], file: target }),
    );
    expect(exit).toBe(0);
    expect(sink.writes).toEqual([`${target}\ndup\nalpha\nx\n`]);
    expect(JSON.parse(out[0] ?? '').data.edits[0].occurrence).toBe(2);
  });

  test('refuses a block found nowhere and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({ [target]: source }, sink),
      JSON.stringify({ edits: [{ new: 'x', old: 'delta' }], file: target }),
    );
    expect(exit).toBe(1);
    expect(JSON.parse(out[0] ?? '').diagnostics[0]).toContain('was not found');
    expect(sink.writes).toEqual([]);
  });
});

describe('patch-file refusals', () => {
  test('refuses a protected .agents configuration file and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({ '/repo/.agents/package.json': '{}' }, sink),
      JSON.stringify({ edits: [{ new: 'x', old: '{}' }], file: '/repo/.agents/package.json' }),
    );
    expect(exit).toBe(1);
    expect(JSON.parse(out[0] ?? '').diagnostics[0]).toContain('Refusing to patch protected');
    expect(sink.writes).toEqual([]);
  });

  test('creates a missing target from a seeding edit and verifies the read-back', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({}, sink),
      JSON.stringify({ edits: [{ new: 'seeded\n', old: '' }], file: target }),
    );
    expect(exit).toBe(0);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data).toEqual({
      created: true,
      edits: [
        {
          endLine: 1,
          newBytes: 7,
          occurrence: 1,
          occurrences: 1,
          oldBytes: 0,
          pass: 'exact',
          score: 1,
          startLine: 1,
        },
      ],
      file: target,
      status: 'applied',
      verification: { linesAfter: 2, linesBefore: 1, readBack: 'match' },
    });
    expect(sink.writes).toEqual([`${target}\nseeded\n`]);
  });

  test('plans a creation without writing under --dry-run', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`, '--dry-run'],
      makeFileSystem({}, sink),
      JSON.stringify({ edits: [{ new: 'seeded\n', old: '' }], file: target }),
    );
    expect(exit).toBe(0);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data.created).toBe(true);
    expect(envelope.data.status).toBe('planned');
    expect(sink.writes).toEqual([]);
  });

  test('refuses a real edit against a missing target and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({}, sink),
      JSON.stringify({ edits: [{ new: 'x', old: 'beta' }], file: target }),
    );
    expect(exit).toBe(1);
    expect(JSON.parse(out[0] ?? '').diagnostics[0]).toContain('the target file is empty');
    expect(sink.writes).toEqual([]);
  });

  test('fails the command when the read-back does not match the written content', async () => {
    const sink = { writes: [] as string[] };
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({ [target]: source }, sink, true),
    );
    expect(exit).toBe(1);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.diagnostics[0]).toContain('Read-back verification failed');
    expect(envelope.data.verification.readBack).toBe('mismatch');
  });
});

describe('patch-file command surface', () => {
  test('rejects a request path outside the temporary directory with usage exit 2', async () => {
    const { exit, out } = await run(
      ['/Users/rhuang/request.json'],
      makeFileSystem({ [target]: source }),
    );
    expect(exit).toBe(2);
    expect(JSON.parse(out[0] ?? '').diagnostics[0]).toContain('temporary directory');
  });

  test('rejects an invalid JSON request with usage exit 2', async () => {
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`],
      makeFileSystem({ [target]: source }),
      '{bad',
    );
    expect(exit).toBe(2);
    expect(JSON.parse(out[0] ?? '').diagnostics[0]).toContain('valid JSON');
  });

  test('prints only the receipt with --format text', async () => {
    const { exit, out } = await run(
      [`${tmpdir()}/request.json`, '--format', 'text'],
      makeFileSystem({ [target]: source }),
    );
    expect(exit).toBe(0);
    expect(JSON.parse(out[0] ?? '').status).toBe('applied');
  });

  test('rejects a wrong argument count with usage exit 2', async () => {
    const { exit } = await run([], makeFileSystem({ [target]: source }));
    expect(exit).toBe(2);
    const two = await run(
      [`${tmpdir()}/a.json`, `${tmpdir()}/b.json`],
      makeFileSystem({ [target]: source }),
    );
    expect(two.exit).toBe(2);
  });

  test('answers --help with exit 0 and the usage contract', async () => {
    const { context, out } = makeContext();
    expect(await runCommand(command, ['--help'], context)).toBe(0);
    expect(out[0]).toContain('patch-file');
    expect(out[0]).toContain('apply');
  });
});
