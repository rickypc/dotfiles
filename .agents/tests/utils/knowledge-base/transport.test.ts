import { expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as realSdkClient from '@modelcontextprotocol/sdk/client/index.js';
import * as realSdkStdio from '@modelcontextprotocol/sdk/client/stdio.js';
import * as realBunModule from 'bun';
import * as realContracts from '../../../utils/contracts.js';
import * as realSearchFallback from '../../../utils/knowledge-base/search-fallback.js';
import type { KnowledgeBaseBackendResult } from '../../../utils/knowledge-base/transport.js';
import * as realProcessModule from '../../../utils/process.js';

// Tool-call timeouts run on real timers; the hang fixture proves the timeout path end to end, and
// the stdio fixture servers exercise the real spawn boundaries.
mock.module('node:os', () => realOs);
mock.module('./contracts.js', () => realContracts);
mock.module('./process.js', () => realProcessModule);
mock.module('./search-fallback.js', () => realSearchFallback);
mock.module('@modelcontextprotocol/sdk/client/index.js', () => realSdkClient);
mock.module('bun', () => realBunModule);

// The SDK transport boundary is wrapped (not replaced) so fixture connections keep working
// while the constructor options are recorded for the cwd-pin assertion.
const sdkStdioOptions: unknown[] = [];
class RecordingStdioTransport extends realSdkStdio.StdioClientTransport {
  constructor(options: ConstructorParameters<typeof realSdkStdio.StdioClientTransport>[0]) {
    sdkStdioOptions.push(options);
    super(options);
  }
}
mock.module('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  ...realSdkStdio,
  StdioClientTransport: RecordingStdioTransport,
}));

const {
  backendChildEnvironment,
  createBuiltinMcpClient,
  createSdkMcpClient,
  parseBackendEnvelope,
  probeKnowledgeBaseTransport,
  redactBackendStorePaths,
  knowledgeBaseBackendBinary,
  knowledgeBaseCliCommand,
} = await import('../../../utils/knowledge-base/transport.js');

const fixtureServer = join(import.meta.dir, '..', '..', 'fixtures', 'fake-mcp-server.ts');

const envelopeLine = (text: string, isError = false) =>
  JSON.stringify({ content: [{ text, type: 'text' }], isError });

const result = (stdout: string, code = 0) => ({ code, stderr: '', stdout });

test('renders a boolean backend argument as flag text in the CLI transport command', () => {
  const command = knowledgeBaseCliCommand({
    args: { async: true, repo_path: '/repo', status: false },
    tool: 'index_repository',
  });
  expect(command.args).toEqual([
    'cli',
    '--quiet',
    '--json',
    'index_repository',
    '--async',
    'true',
    '--repo_path',
    '/repo',
    '--status',
    'false',
  ]);
});

test('renders one backend operation as the CLI transport command', () => {
  const previousXdgCacheHome = Bun.env.XDG_CACHE_HOME;
  try {
    Bun.env.XDG_CACHE_HOME = '/tmp/knowledge-base-xdg';
    const command = knowledgeBaseCliCommand({
      args: { project: 'repo', query: 'needle' },
      tool: 'search_graph',
    });
    expect(command.command).toBe('codebase-memory-mcp');
    expect(command.args).toEqual([
      'cli',
      '--quiet',
      '--json',
      'search_graph',
      '--project',
      'repo',
      '--query',
      'needle',
    ]);
    expect(command.environment).toEqual({
      HOME: realOs.homedir(),
      LOCAL_RAG_LOG_LEVEL: 'error',
      XDG_CACHE_HOME: '/tmp/knowledge-base-xdg',
    });
    expect(command.cwd).toBe('/tmp/knowledge-base-xdg/codebase-memory-mcp');
  } finally {
    if (previousXdgCacheHome === undefined) {
      delete Bun.env.XDG_CACHE_HOME;
    } else {
      Bun.env.XDG_CACHE_HOME = previousXdgCacheHome;
    }
  }
});

test('pins the backend child environment for the canonical cache root', () => {
  const previousXdgCacheHome = Bun.env.XDG_CACHE_HOME;
  try {
    Bun.env.XDG_CACHE_HOME = '/tmp/knowledge-base-xdg';
    expect(backendChildEnvironment()).toEqual({
      HOME: realOs.homedir(),
      XDG_CACHE_HOME: '/tmp/knowledge-base-xdg',
    });
    delete Bun.env.XDG_CACHE_HOME;
    expect(backendChildEnvironment()).toEqual({
      HOME: realOs.homedir(),
      XDG_CACHE_HOME: `${realOs.homedir()}/.cache`,
    });
  } finally {
    if (previousXdgCacheHome === undefined) {
      delete Bun.env.XDG_CACHE_HOME;
    } else {
      Bun.env.XDG_CACHE_HOME = previousXdgCacheHome;
    }
  }
});

test('parses MCP result envelopes and falls back to raw text', () => {
  expect(parseBackendEnvelope(envelopeLine('projects: 1'))).toEqual({
    error: null,
    isError: false,
    text: 'projects: 1',
  });
  expect(parseBackendEnvelope(`noise\n${envelopeLine('failed', true)}`)).toEqual({
    error: 'failed',
    isError: true,
    text: 'failed',
  } satisfies KnowledgeBaseBackendResult);
  expect(parseBackendEnvelope('plain backend text')).toEqual({
    error: null,
    isError: false,
    text: 'plain backend text',
  });
  expect(parseBackendEnvelope('')).toEqual({
    error: 'empty backend response',
    isError: false,
    text: '',
  });
});

test('probes the MCP stdio transport when forced against a controlled server', async () => {
  const executor = mock(async () => result(''));
  const probe = await probeKnowledgeBaseTransport({
    binary: 'bun',
    executor,
    force: 'mcp',
    serverArgs: [fixtureServer],
  });
  expect(probe.attempt.status).toBe('found');
  expect(probe.attempt.strategy).toBe('transport-probe');
  expect(probe.attempt.detail).toContain('MCP stdio transport forced and available');
  expect(probe.transport?.kind).toBe('mcp');
  expect(executor).not.toHaveBeenCalled();
  const transport = probe.transport;
  if (!transport) {
    throw new Error('Expected a probed MCP transport.');
  }
  const answered = await transport.call({ args: {}, tool: 'list_projects' });
  expect(answered.text).toBe('fixture:list_projects');
  expect(answered.isError).toBeFalse();
  await transport.close();
});

test('the built-in MCP client speaks the fixture protocol directly', async () => {
  const client = await createBuiltinMcpClient('bun', [fixtureServer]);
  if (!client) {
    throw new Error('Expected the built-in MCP client to connect.');
  }
  const answered = await client.callTool('list_projects', {});
  expect(answered.text).toBe('fixture:list_projects');
  await client.close();
  await client.close();
});

test('the SDK MCP client speaks the fixture protocol directly', async () => {
  const client = await createSdkMcpClient('bun', [fixtureServer]);
  if (!client) {
    throw new Error('Expected the SDK MCP client to connect.');
  }
  const answered = await client.callTool('search_graph', { project: 'repo' });
  expect(answered.text).toBe('fixture:search_graph');
  await client.close();
});

test('both MCP clients return undefined for unavailable servers', async () => {
  expect(
    createSdkMcpClient('definitely-missing-knowledge-base-binary', []),
  ).resolves.toBeUndefined();
  expect(
    createBuiltinMcpClient('definitely-missing-knowledge-base-binary', []),
  ).resolves.toBeUndefined();
  expect(createBuiltinMcpClient('bun', ['-e', 'Bun.exit(0)'])).resolves.toBeUndefined();
});

test('the mcp transport settles its close even when the client close fails', async () => {
  const probe = await probeKnowledgeBaseTransport({
    executor: mock(async () => result(envelopeLine('projects: 0'))),
    force: 'mcp',
    mcpClientFactory: () => [
      async () => ({
        callTool: async () => ({ error: null, isError: false, text: 'probe ok' }),
        close: async () => {
          throw new Error('close failed');
        },
      }),
    ],
  });
  expect(probe.transport?.kind).toBe('mcp');
  expect(probe.transport?.close()).resolves.toBeUndefined();
});

test('a forced MCP probe moves past failing and throwing clients, then reports unavailable', async () => {
  const executor = mock(async () => result(envelopeLine('projects: 0')));
  const probe = await probeKnowledgeBaseTransport({
    executor,
    force: 'mcp',
    mcpClientFactory: () => [
      async () => {
        throw new Error('client creation failed');
      },
      async () => ({
        callTool: async () => {
          throw new Error('probe call failed');
        },
        close: async () => undefined,
      }),
      async () => ({
        callTool: async () => ({ error: 'denied', isError: true, text: '' }),
        close: async () => undefined,
      }),
    ],
  });
  expect(probe.transport).toBeNull();
  expect(probe.attempt.status).toBe('error');
  expect(probe.attempt.detail).toBe('MCP transport forced but unavailable.');
  expect(executor).not.toHaveBeenCalled();
});

test('the default probe prefers the MCP stdio transport when it answers', async () => {
  const executor = mock(async () => result(envelopeLine('projects: 0')));
  const probe = await probeKnowledgeBaseTransport({
    executor,
    mcpClientFactory: () => [
      async () => ({
        callTool: async () => ({ error: null, isError: false, text: 'probe ok' }),
        close: async () => undefined,
      }),
    ],
  });
  expect(probe.transport?.kind).toBe('mcp');
  expect(probe.attempt.status).toBe('found');
  expect(probe.attempt.detail).toContain('MCP stdio transport is primary and available');
  expect(executor).not.toHaveBeenCalled();
});

test('the default probe falls back to the CLI transport when no MCP client answers', async () => {
  const executor = mock(async () => result(envelopeLine('projects: 0')));
  const factory = mock((): readonly never[] => []);
  const probe = await probeKnowledgeBaseTransport({
    binary: 'definitely-missing-knowledge-base-binary',
    executor,
    mcpClientFactory: factory,
  });
  expect(factory).toHaveBeenCalled();
  expect(probe.transport?.kind).toBe('cli');
  expect(probe.attempt.status).toBe('found');
  expect(probe.attempt.detail).toContain(
    'CLI transport answered list_projects after the MCP route',
  );
  const answered = await probe.transport?.call({ args: {}, tool: 'list_projects' });
  expect(answered?.text).toBe('projects: 0');
});

test('the default probe lists both failed routes when MCP and CLI miss', async () => {
  const executor = mock(async () => result('denied', 1));
  const probe = await probeKnowledgeBaseTransport({
    binary: 'definitely-missing-knowledge-base-binary',
    executor,
    mcpClientFactory: () => [],
  });
  expect(probe.transport).toBeNull();
  expect(probe.attempt.status).toBe('error');
  expect(probe.attempt.detail).toContain('No backend transport answered');
  expect(probe.attempt.detail).toContain('MCP stdio route and the CLI route both failed');
});

test('honors forced transports for deterministic routing', async () => {
  const none = await probeKnowledgeBaseTransport({
    executor: mock(async () => result('')),
    force: 'none',
  });
  expect(none.transport).toBeNull();
  expect(none.attempt.status).toBe('skipped');
  const cliExecutor = mock(async () => result(envelopeLine('ok')));
  const cli = await probeKnowledgeBaseTransport({ executor: cliExecutor, force: 'cli' });
  expect(cli.transport?.kind).toBe('cli');
  const mcpExecutor = mock(async () => result(envelopeLine('ok')));
  const missingMcp = await probeKnowledgeBaseTransport({
    binary: 'definitely-missing-knowledge-base-binary',
    executor: mcpExecutor,
    force: 'mcp',
  });
  expect(missingMcp.transport).toBeNull();
  expect(missingMcp.attempt.status).toBe('error');
  expect(missingMcp.attempt.detail).toContain('MCP transport forced but unavailable');
  expect(mcpExecutor).not.toHaveBeenCalled();
});

test('the CLI transport maps exit codes and backend errors onto the envelope', async () => {
  const outputs = [
    result(envelopeLine('probe answer')),
    result(envelopeLine('first answer')),
    result('plain text answer'),
    result(envelopeLine('backend refused', true), 1),
    result('denied without envelope', 3),
  ];
  const executor = mock(async () => outputs.shift() ?? result('', 1));
  const transport = (await probeKnowledgeBaseTransport({ executor, force: 'cli' })).transport;
  if (!transport) {
    throw new Error('Expected a CLI transport.');
  }
  expect(await transport.call({ args: {}, tool: 'list_projects' })).toEqual({
    error: null,
    isError: false,
    text: 'first answer',
  });
  expect(await transport.call({ args: {}, tool: 'list_projects' })).toMatchObject({
    isError: false,
    text: 'plain text answer',
  });
  expect(await transport.call({ args: {}, tool: 'list_projects' })).toMatchObject({
    error: 'backend refused',
    isError: true,
  });
  expect(await transport.call({ args: {}, tool: 'list_projects' })).toMatchObject({
    error: 'denied without envelope',
    isError: true,
  });
  await transport.close();
  let throwingCalls = 0;
  const throwing = mock(async () => {
    throwingCalls += 1;
    if (throwingCalls === 1) {
      return result(envelopeLine('probe ok'));
    }
    throw new Error('spawn failed');
  });
  const failing = (await probeKnowledgeBaseTransport({ executor: throwing, force: 'cli' }))
    .transport;
  expect(failing?.call({ args: {}, tool: 'list_projects' })).resolves.toMatchObject({
    error: 'spawn failed',
    isError: true,
  });
});

test('redacts the backend storage directory from every text surface', () => {
  const home = `${homedir()}<backend-store>/projects.db`;
  expect(redactBackendStorePaths(home)).toBe('<backend-store>/projects.db');
  expect(redactBackendStorePaths('path /x<backend-store>/y end')).toBe(
    'path /x<backend-store>/y end',
  );
  expect(redactBackendStorePaths('clean text')).toBe('clean text');
});

test('resolves the backend binary from options and environment', () => {
  const previous = Bun.env.KNOWLEDGE_BASE_BACKEND_BINARY;
  try {
    Bun.env.KNOWLEDGE_BASE_BACKEND_BINARY = '/env/bin/backend';
    expect(knowledgeBaseBackendBinary()).toBe('/env/bin/backend');
    expect(knowledgeBaseBackendBinary('/opt/other')).toBe('/opt/other');
    delete Bun.env.KNOWLEDGE_BASE_BACKEND_BINARY;
    expect(knowledgeBaseBackendBinary()).toBe('codebase-memory-mcp');
  } finally {
    if (previous === undefined) {
      delete Bun.env.KNOWLEDGE_BASE_BACKEND_BINARY;
    } else {
      Bun.env.KNOWLEDGE_BASE_BACKEND_BINARY = previous;
    }
  }
});

test('parseBackendEnvelope skips malformed JSON lines', () => {
  expect(parseBackendEnvelope('{not json\nplain tail')).toEqual({
    error: null,
    isError: false,
    text: '{not json\nplain tail',
  });
});

test('the built-in client rejects a server error response after ignoring noise', async () => {
  const noisyServer = [
    // biome-ignore lint/security/noSecrets: deterministic test or regex fixture content, not a credential
    'Bun.stdout.write(\'{"jsonrpc":"2.0","method":"log"}\\n\');',
    // biome-ignore lint/security/noSecrets: deterministic test or regex fixture content, not a credential
    'Bun.stdout.write(\'{"jsonrpc":"2.0","id":999,"result":{}}\\n\');',
    // biome-ignore lint/security/noSecrets: deterministic test or regex fixture content, not a credential
    'Bun.stdout.write(\'{"jsonrpc":"2.0","id":1,"error":{"message":"boom"}}\\n\');',
  ].join('');
  expect(createBuiltinMcpClient('bun', ['-e', noisyServer])).resolves.toBeUndefined();
});

test('the built-in client times out a hanging tool call', async () => {
  const client = await createBuiltinMcpClient('bun', [fixtureServer]);
  if (!client) {
    throw new Error('Expected the built-in MCP client to connect.');
  }
  expect(client.callTool('hang', {}, 50)).rejects.toThrow('timed out');
  await client.close();
});

test('the built-in client ignores non-JSON server output while settling initialize', async () => {
  const junkServer = [
    "Bun.stdout.write('server banner text\\n');",
    // biome-ignore lint/security/noSecrets: deterministic test or regex fixture content, not a credential
    'Bun.stdout.write(\'{"jsonrpc":"2.0","id":1,"error":{"message":"boom"}}\\n\');',
  ].join('');
  expect(createBuiltinMcpClient('bun', ['-e', junkServer])).resolves.toBeUndefined();
});

test('parseBackendEnvelope keeps scanning past a JSON object without a content key', () => {
  expect(parseBackendEnvelope('{"noise": true}\n{"content":[{"text":"second"}]}')).toEqual({
    error: null,
    isError: false,
    text: 'second',
  });
});

test('a forced MCP probe survives a failed probe call whose close also throws', async () => {
  const executor = mock(async () => result(envelopeLine('projects: 0')));
  const probe = await probeKnowledgeBaseTransport({
    executor,
    force: 'mcp',
    mcpClientFactory: () => [
      async () => ({
        callTool: async () => {
          throw new Error('probe call failed');
        },
        close: async () => {
          throw new Error('close also failed');
        },
      }),
    ],
  });
  expect(probe.transport).toBeNull();
  expect(probe.attempt.status).toBe('error');
  expect(probe.attempt.detail).toBe('MCP transport forced but unavailable.');
});

test('the built-in client rejects pending waiters when the stdout read stream fails', async () => {
  const bunGlobal = Bun as { spawn: typeof Bun.spawn };
  const realSpawn = bunGlobal.spawn;
  const spawnCommands: string[][] = [];
  const killSignals: number[] = [];
  const spawnCwds: (string | undefined)[] = [];
  const previousXdgCacheHome = Bun.env.XDG_CACHE_HOME;
  try {
    Bun.env.XDG_CACHE_HOME = '/tmp/knowledge-base-xdg';
    bunGlobal.spawn = ((options: { cmd: readonly string[]; cwd?: string }) => {
      spawnCommands.push([...options.cmd]);
      spawnCwds.push(options.cwd);
      return {
        kill: async (signal?: number) => {
          killSignals.push(signal ?? 0);
        },
        stdin: { flush: () => {}, write: () => 0 },
        stdout: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error('stdout read failed'));
          },
        }),
      };
    }) as unknown as typeof Bun.spawn;
    expect(createBuiltinMcpClient('bun', ['-e', ''])).resolves.toBeUndefined();
  } finally {
    bunGlobal.spawn = realSpawn;
    if (previousXdgCacheHome === undefined) {
      delete Bun.env.XDG_CACHE_HOME;
    } else {
      Bun.env.XDG_CACHE_HOME = previousXdgCacheHome;
    }
  }
  expect(spawnCommands).toEqual([['bun', '-e', '']]);
  expect(spawnCwds).toEqual(['/tmp/knowledge-base-xdg/codebase-memory-mcp']);
  expect(killSignals).toEqual([9]);
});

test('the SDK transport receives the canonical cache root as its spawn cwd', async () => {
  const client = await createSdkMcpClient('bun', [fixtureServer]);
  if (!client) {
    throw new Error('Expected the SDK MCP client to connect.');
  }
  const options = sdkStdioOptions.at(-1) as { command?: string; cwd?: string };
  expect(options.command).toBe('bun');
  expect(options.cwd).toBe(`${realOs.homedir()}/.cache/codebase-memory-mcp`);
  await client.close();
});

test('renders a numeric backend argument as flag text in the CLI transport command', () => {
  const command = knowledgeBaseCliCommand({
    args: { limit: 8, project: 'repo', query: 'needle' },
    tool: 'search_graph',
  });
  expect(command.args).toEqual([
    'cli',
    '--quiet',
    '--json',
    'search_graph',
    '--limit',
    '8',
    '--project',
    'repo',
    '--query',
    'needle',
  ]);
});
