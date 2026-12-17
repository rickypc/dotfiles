import { afterEach, expect, mock, test } from 'bun:test';

import {
  fileCommands,
  type KnowledgeBaseFileDependencies,
} from '../../../scripts/knowledge-base/files-cli.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { KnowledgeBaseTransport } from '../../../utils/knowledge-base/transport.js';
import type { CommandExecutor } from '../../../utils/process.js';

// The file verbs as a command of their own, the way the full knowledge-base CLI mounts them.
const createCommand = (overrides: Partial<KnowledgeBaseFileDependencies> = {}) => ({
  commands: fileCommands(overrides),
  defaultCommand: 'find',
  script: 'scripts/knowledge-base/index.ts',
  summary: 'The file verbs of the knowledge-base CLI.',
});
const command = createCommand();
afterEach(() => {
  process.exitCode = undefined;
});

const probeFor = (transport: KnowledgeBaseTransport | null) =>
  mock(async () => ({
    attempt: {
      command: 'probe',
      detail: transport ? 'available' : 'unavailable',
      status: 'found',
      strategy: 'transport-probe',
    } as const,
    transport,
  }));

const executor: CommandExecutor = mock(async () => ({ code: 0, stderr: '', stdout: '' }));

const execute = async (
  args: readonly string[],
  overrides: Parameters<typeof createCommand>[0] = {},
) => {
  const out: string[] = [];
  const err: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => err.push(message),
  };
  const code = await runCommand(createCommand(overrides), args, context);
  return { code, err, out };
};

const requestOf = async (args: readonly string[]) => {
  const { out } = await execute([...args, '--verbose'], {
    executor,
    probe: probeFor(null),
    read: mock(),
    temporaryDirectory: '/os-temp',
  });
  return JSON.parse(out[0] ?? '{}').data ?? JSON.parse(out[0] ?? '{}').data;
};

const run = async (
  args: readonly string[],
  write: (message: string) => void,
  read: (path: string) => Promise<string | Buffer>,
  temporaryDirectory: string,
  probe: Parameters<typeof createCommand>[0] extends infer T
    ? NonNullable<T extends { probe?: infer P } ? P : never>
    : never,
  runner: CommandExecutor,
): Promise<void> => {
  const { code, out } = await execute([...args], {
    executor: runner,
    probe,
    read,
    temporaryDirectory,
  });
  write(JSON.stringify(JSON.parse(out[0] ?? '{}').data, null, 2));
  if (code !== 0) {
    process.exitCode = code;
  }
};

test('parses the three-verb grammar and the bare find alias', async () => {
  expect((await requestOf(['/repo', 'how', 'does', 'x', 'work'])).query).toMatchObject({
    input: ['how does x work'],
    root: '/repo',
  });
  expect((await requestOf(['find', '/repo', 'needle'])).query).toMatchObject({
    input: ['needle'],
  });
  expect((await requestOf(['/repo', 'needle', '--raw'])).query).toMatchObject({
    input: ['needle'],
  });
  expect((await requestOf(['open', '/repo', '/repo/file.ts', 'extra'])).verb).toBe('read');
  expect((await requestOf(['inspect', '/repo', '/os-temp/request.jsonl'])).verb).toBe('inspect');
});

test('rejects malformed invocations with usage exit 2', async () => {
  for (const args of [
    [],
    ['repo'],
    ['find', '/repo'],
    ['open', '/repo'],
    ['inspect', '/repo'],
    ['inspect', '/repo', '/os-temp/a.jsonl', 'extra'],
    ['open', '/repo', ' '],
    ['find', 'relative', 'needle'],
    ['/repo', ' '],
  ] as const) {
    expect((await execute([...args])).code).toBe(2);
  }
});

test('runs a search through the wrapper and prints the envelope', async () => {
  const write = mock();
  const executorCalls = mock(async () => ({
    code: 0,
    stderr: '',
    stdout: '/repo/needle.ts:4:needle found',
  })) as unknown as CommandExecutor;
  await run(['/repo', 'needle'], write, mock(), '/os-temp', probeFor(null), executorCalls);
  const printed = JSON.parse(String(write.mock.calls[0]?.[0])) as {
    status: string;
    source: string;
  };
  expect(printed.status).toBe('found');
  expect(printed.source).toBe('fallback');
  expect(process.exitCode).toBeUndefined();
});

test('sets the exit code only for error envelopes', async () => {
  const write = mock();
  await run(
    ['open', '/repo', '/outside/file.ts'],
    write,
    mock(),
    '/os-temp',
    probeFor(null),
    executor,
  );
  const printed = JSON.parse(String(write.mock.calls[0]?.[0])) as { ok: boolean; status: string };
  expect(printed.ok).toBeFalse();
  expect(printed.status).toBe('error');
  expect(process.exitCode).toBe(1);
});

test('runs an inspection from an OS-temporary JSONL request', async () => {
  const write = mock();
  const read = mock(async () => '{"operation":"schema"}');
  const calls: string[] = [];
  const transport: KnowledgeBaseTransport = {
    call: mock(async (call: { tool: string }) => {
      calls.push(call.tool);
      if (call.tool === 'list_projects') {
        return {
          error: null,
          isError: false,
          text: 'projects: 1  (cols: name root_path branch)\n  repo /repo main\ntotal: 1',
        };
      }
      if (call.tool === 'index_status') {
        return {
          error: null,
          isError: false,
          text: 'status: ready\nindexed_at: 2026-09-25T08:22:24Z',
        };
      }
      return { error: null, isError: false, text: 'schema body' };
    }),
    close: mock(async () => undefined),
    kind: 'mcp',
  };
  await run(
    ['inspect', '/repo', '/os-temp/request.jsonl'],
    write,
    read,
    '/os-temp',
    probeFor(transport),
    executor,
  );
  expect(read).toHaveBeenCalledWith('/os-temp/request.jsonl');
  expect(calls).toEqual(['list_projects', 'index_status', 'get_graph_schema']);
  const printed = JSON.parse(String(write.mock.calls[0]?.[0])) as {
    results: readonly { detail: string }[];
    verb: string;
  };
  expect(printed.verb).toBe('inspect');
  expect(printed.results[0]?.detail).toBe('schema body');
});

test('rejects an inspection request outside the OS temporary directory', async () => {
  const write = mock();
  const transport: KnowledgeBaseTransport = {
    call: mock(async () => ({ error: null, isError: false, text: 'unused' })),
    close: mock(async () => undefined),
    kind: 'mcp',
  };
  await run(
    ['inspect', '/repo', '/project/request.jsonl'],
    write,
    mock(),
    '/os-temp',
    probeFor(transport),
    executor,
  );
  const printed = JSON.parse(String(write.mock.calls[0]?.[0])) as { status: string };
  expect(printed.status).toBe('error');
  expect(write.mock.calls[0]?.[0]).toContain('OS temporary directory');
  expect(process.exitCode).toBe(1);
});

test('answers --help with the three verbs and the omittable search name', async () => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => out.push(message),
  };
  expect(await runCommand(command, ['--help'], context)).toBe(0);
  expect(out[0]).toContain('inspect');
  expect(out[0]).toContain('may be omitted');
});

test('rejects an inspection when no transport is available', async () => {
  const write = mock();
  await run(
    ['inspect', '/repo', '/os-temp/request.jsonl'],
    write,
    mock(),
    '/os-temp',
    probeFor(null),
    executor,
  );
  const printed = JSON.parse(String(write.mock.calls[0]?.[0])) as { status: string };
  expect(printed.status).toBe('error');
  expect(write.mock.calls[0]?.[0]).toContain('Inspection reads require a backend transport.');
  expect(process.exitCode).toBe(1);
});

test('rejects an inspection when no project index matches the root', async () => {
  const write = mock();
  const transport: KnowledgeBaseTransport = {
    call: mock(async () => ({
      error: null,
      isError: false,
      text: 'projects: 1  (cols: name root_path branch)\n  other /other main\ntotal: 1',
    })),
    close: mock(async () => undefined),
    kind: 'cli',
  };
  await run(
    ['inspect', '/repo', '/os-temp/request.jsonl'],
    write,
    mock(async () => '{"operation":"schema"}'),
    '/os-temp',
    probeFor(transport),
    executor,
  );
  const printed = JSON.parse(String(write.mock.calls[0]?.[0])) as { status: string };
  expect(printed.status).toBe('error');
  expect(write.mock.calls[0]?.[0]).toContain('No matching project index');
  expect(process.exitCode).toBe(1);
});

test('the default output condenses attempts and --verbose restores commands', async () => {
  const transport: KnowledgeBaseTransport = {
    call: mock(async (call: { readonly tool: string }) => ({
      error: call.tool === 'index_repository' ? 'indexing denied' : null,
      isError: call.tool === 'index_repository',
      text: 'projects: 1  (cols: name root_path branch)\n  other /other main\ntotal: 1',
    })),
    close: mock(async () => undefined),
    kind: 'mcp',
  };
  const searchExecutor = mock(async () => ({
    code: 0,
    stderr: '',
    stdout: '/repo/needle.ts:4:needle found',
  })) as unknown as CommandExecutor;
  const condensedWrite = mock();
  await run(
    ['/repo', 'needle'],
    condensedWrite,
    mock(),
    '/os-temp',
    probeFor(transport),
    searchExecutor,
  );
  const condensed = JSON.parse(String(condensedWrite.mock.calls[0]?.[0])) as {
    attempts: Readonly<Record<string, unknown>>[];
  };
  expect(condensed.attempts.length).toBeGreaterThan(0);
  for (const attempt of condensed.attempts) {
    expect(Object.keys(attempt).sort()).toEqual(['status', 'strategy']);
  }
  const verboseWrite = mock();
  await run(
    ['/repo', 'needle', '--verbose'],
    verboseWrite,
    mock(),
    '/os-temp',
    probeFor(transport),
    searchExecutor,
  );
  const verbose = JSON.parse(String(verboseWrite.mock.calls[0]?.[0])) as {
    attempts: Readonly<Record<string, unknown>>[];
  };
  expect(verbose.attempts.some((attempt) => typeof attempt.command === 'string')).toBeTrue();
  expect(verbose.attempts.some((attempt) => typeof attempt.detail === 'string')).toBeTrue();
});

test('prints plain lines with --format text and the envelope with --format json', async () => {
  const overrides = {
    executor,
    probe: probeFor(null),
    read: mock(),
    temporaryDirectory: '/os-temp',
  };
  const plain = await execute(['/repo', 'needle', '--format', 'text'], overrides);
  expect(plain.out[0]).toMatch(/^status: /u);
  const json = await execute(['/repo', 'needle', '--format', 'json'], overrides);
  expect(typeof JSON.parse(json.out[0] ?? '').data.status).toBe('string');
});
const fileDependencies = () => {
  const apply = mock(async (_request: unknown) => ({
    created: false,
    edits: [{}],
    verification: { linesAfter: 3, linesBefore: 2, readBack: 'match' },
  }));
  const moved: string[] = [];
  const files = {
    appendManifest: mock(async (_row: string) => {}),
    apply,
    exists: async (path: string) => !path.endsWith('new.txt'),
    hashFile: async () => 'hash',
    moveToTrash: async (path: string) => {
      moved.push(path);
      return '/trash/file';
    },
    now: () => '2026-12-15T00:00:00.000Z',
    readRequest: async (path: string) =>
      JSON.stringify({
        edits: [{ new: 'b', old: 'a' }],
        file: path.includes('create') ? '/repo/new.txt' : '/repo/old.txt',
      }),
    temporaryDirectory: '/os-temp',
  };
  return { apply, files, moved };
};
test.each([
  ['edit', ['edit', '/repo', '/os-temp/req.json'], 'status: done (edit)'],
  ['write', ['write', '/repo', '/os-temp/create.json'], 'status: done (write)'],
])('runs the %s verb through the file dependencies', async (_name, args, line) => {
  const { files } = fileDependencies();
  const { out } = await execute([...args, '--format', 'text'], { files });
  expect(out[0]).toContain(line);
});
test('moves a path to the trash and prints the manifest facts', async () => {
  const { files, moved } = fileDependencies();
  const { out } = await execute(
    ['move', '/repo', '/repo/old.txt', 'superseded', 'by', 'x', '--format', 'text'],
    {
      files,
    },
  );
  expect(moved).toEqual(['/repo/old.txt']);
  expect(out[0]).toBe(
    'status: done (move)\nsource: /repo/old.txt\ndestination: /trash/file\nsha256: hash\nreason: superseded by x',
  );
});
test('verify prints the gate tail and fails the command on a nonzero exit', async () => {
  const gate = (code: number) => ({
    executor: mock(async () => ({ code, stderr: '', stdout: 'gate output\n' })) as never,
    readOptional: async () => undefined,
  });
  const ok = await execute(['verify', '/repo', '--format', 'text'], { sweep: gate(0) });
  expect(ok.out[0]).toBe(
    ['status: done (verify)', 'command: bun run test', 'exit: 0', 'output:', '  gate output'].join(
      '\n',
    ),
  );
  const bad = await execute(['verify', '/repo', '--format', 'text'], { sweep: gate(1) });
  expect(bad.code).toBe(1);
  expect(bad.err[0]).toContain('exit: 1');
});
test('search --all lists paged matches and plain text says how many', async () => {
  const sweep = {
    executor: mock(async () => ({
      code: 0,
      stderr: '',
      stdout: '/repo/a.ts:1:needle one\n/repo/b.ts:2:needle two\n',
    })) as never,
    readOptional: async () => undefined,
  };
  const json = await execute(
    ['find', '/repo', 'needle', '--all', '--page', '1', '--format', 'json'],
    { sweep },
  );
  expect(JSON.parse(json.out[0] ?? '').data.lines).toEqual([
    'a.ts:1:needle one',
    'b.ts:2:needle two',
  ]);
  const text = await execute(['find', '/repo', 'needle', '--all', '--format', 'text'], { sweep });
  expect(text.out[0]).toBe(
    'status: found (search --all)\nmatches: 2 for "needle" (page 1 of 1)\nresults:\n  a.ts:1:needle one\n  b.ts:2:needle two',
  );
});
test('list reads one directory through the read pipeline', async () => {
  const { out } = await execute(['list', '/repo', '/repo/dir', '--format', 'json'], {
    executor,
    probe: probeFor(null),
    read: mock(),
    temporaryDirectory: '/os-temp',
  });
  expect(JSON.parse(out[0] ?? '').data.verb).toBe('read');
});
test('every verb renders its own data as plain text', () => {
  const commands = createCommand().commands ?? {};
  const envelopeData = {
    found: true,
    next: [],
    reliability: { caveats: [] },
    results: [],
    source: 'graph',
    status: 'found',
    transport: 'mcp',
  };
  for (const verb of ['inspect', 'list', 'open', 'find']) {
    expect(commands[verb]?.renderText?.(envelopeData)).toBe(
      'status: found (graph via mcp)\nresults: none',
    );
  }
  expect(
    commands.find?.renderText?.({ lines: ['a:1:x'], page: 1, pages: 1, query: 'x', total: 1 }),
  ).toBe('status: found (search --all)\nmatches: 1 for "x" (page 1 of 1)\nresults:\n  a:1:x');
  expect(
    commands.edit?.renderText?.({
      created: false,
      edits: 1,
      file: '/r/a',
      linesAfter: 2,
      linesBefore: 1,
      readBack: 'match',
      repairs: [],
      verb: 'edit',
    }),
  ).toContain('status: done (edit)');
  expect(
    commands.write?.renderText?.({
      created: true,
      edits: 1,
      file: '/r/b',
      linesAfter: 1,
      linesBefore: 0,
      readBack: 'match',
      repairs: [],
      verb: 'write',
    }),
  ).toContain('status: done (write)');
  expect(
    commands.move?.renderText?.({ destination: '/t', reason: 'r', sha256: 'h', source: '/r/a' }),
  ).toContain('destination: /t');
  expect(
    commands.verify?.renderText?.({ command: 'bun run test', exitCode: 0, ok: true, tail: ['t'] }),
  ).toBe(
    ['status: done (verify)', 'command: bun run test', 'exit: 0', 'output:', '  t'].join('\n'),
  );
});
