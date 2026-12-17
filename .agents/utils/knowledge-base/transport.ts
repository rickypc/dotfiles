import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { errorMessage } from '../cli/errors.js';
import type { CommandSpec } from '../contracts.js';
import { bunExecutor, type CommandExecutor } from '../process.js';
import { commandText, type SearchAttempt } from './search-fallback.js';

/** A backend argument value; booleans and numbers stay native because the MCP backend ignores or rejects their string form. */
export type BackendArgument = boolean | number | string;

interface JsonRpcMessage {
  readonly error?: { readonly message?: unknown };
  readonly id?: unknown;
  readonly result?: unknown;
}

/** One backend operation, rendered as MCP tool arguments or CLI flags by the transport. */
export interface KnowledgeBaseBackendCall {
  readonly args: Readonly<Record<string, BackendArgument>>;
  readonly timeoutMs?: number;
  readonly tool: string;
}

/** The normalized MCP result envelope both transports return. */
export interface KnowledgeBaseBackendResult {
  readonly error: string | null;
  readonly isError: boolean;
  readonly structuredContent?: unknown;
  readonly text: string;
}

export interface KnowledgeBaseTransport {
  readonly call: (call: KnowledgeBaseBackendCall) => Promise<KnowledgeBaseBackendResult>;
  readonly close: () => Promise<void>;
  readonly kind: KnowledgeBaseTransportKind;
}

export type KnowledgeBaseTransportKind = 'cli' | 'mcp';

export interface KnowledgeBaseTransportOptions {
  readonly binary?: string;
  readonly executor?: CommandExecutor;
  readonly force?: 'cli' | 'mcp' | 'none';
  readonly mcpClientFactory?: (
    binary: string,
    serverArgs: readonly string[],
  ) => readonly McpClientThunk[];
  readonly serverArgs?: readonly string[];
}

export interface KnowledgeBaseTransportProbe {
  readonly attempt: SearchAttempt;
  readonly transport: KnowledgeBaseTransport | null;
}

interface McpClientLike {
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, BackendArgument>>,
    timeoutMs?: number,
  ) => Promise<KnowledgeBaseBackendResult>;
  readonly close: () => Promise<void>;
}

export type McpClientThunk = () => Promise<McpClientLike | undefined>;

const initializeTimeoutMs = 10_000;
const defaultCallTimeoutMs = 5 * 60_000;
const mcpProtocolVersion = '2025-06-18';

/**
 * The canonical backend cache root every backend child uses as its spawn cwd, resolved with
 * the same environment the child receives. Spawning from the caller cwd breaks the backend's
 * runtime settings load under write-restricted sandboxes.
 */
export const backendCacheRoot = (): string =>
  `${Bun.env.XDG_CACHE_HOME ?? `${homedir()}/.cache`}/codebase-memory-mcp`;

/** Environment guarantees every backend child needs to resolve the canonical cache root. */
export const backendChildEnvironment = (): Record<string, string> => {
  const home = homedir();
  return {
    HOME: home,
    XDG_CACHE_HOME: Bun.env.XDG_CACHE_HOME ?? `${home}/.cache`,
  };
};

const backendResult = (
  content: ReadonlyArray<{ readonly text?: unknown; readonly type?: unknown }>,
  isError: boolean,
  structuredContent?: unknown,
): KnowledgeBaseBackendResult => {
  const text = content
    .map((item) => (typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n');
  return {
    error: isError ? text || 'backend error' : null,
    isError,
    ...(structuredContent === undefined ? {} : { structuredContent }),
    text,
  };
};

/** The cache root, created when missing so a backend child can start on a fresh machine. */
const ensuredBackendCacheRoot = (): string => {
  const root = backendCacheRoot();
  mkdirSync(root, { recursive: true });
  return root;
};

/** Frames one decoded chunk into trimmed lines, keeping the partial tail in the buffer. */
const frameChunk = (
  buffer: string,
  chunk: string,
): { readonly buffer: string; readonly lines: readonly string[] } => {
  const lines: string[] = [];
  let rest = `${buffer}${chunk}`;
  let newline = rest.indexOf('\n');
  while (newline >= 0) {
    const line = rest.slice(0, newline).trim();
    if (line) {
      lines.push(line);
    }
    rest = rest.slice(newline + 1);
    newline = rest.indexOf('\n');
  }
  return { buffer: rest, lines };
};

const fromSdkResult = (result: unknown): KnowledgeBaseBackendResult => {
  const record = (result ?? {}) as {
    readonly content?: unknown;
    readonly isError?: unknown;
    readonly structuredContent?: unknown;
  };
  const content = Array.isArray(record.content) ? record.content : [];
  return backendResult(
    content as ReadonlyArray<{ readonly text?: unknown }>,
    record.isError === true,
    record.structuredContent,
  );
};

/** Loads the official MCP SDK client when the dependency is installed. */
export const createSdkMcpClient = async (
  binary: string,
  serverArgs: readonly string[],
): Promise<McpClientLike | undefined> => {
  try {
    const { Client } = (await import('@modelcontextprotocol/sdk/client/index.js')) as {
      readonly Client: new (
        info: { readonly name: string; readonly version: string },
        options?: { readonly capabilities?: Record<string, unknown> },
      ) => {
        readonly callTool: (request: {
          readonly arguments?: Record<string, BackendArgument>;
          readonly name: string;
        }) => Promise<unknown>;
        readonly close: () => Promise<void>;
        readonly connect: (transport: unknown) => Promise<void>;
      };
    };
    const { StdioClientTransport } = (await import(
      '@modelcontextprotocol/sdk/client/stdio.js'
    )) as {
      readonly StdioClientTransport: new (options: {
        readonly args?: readonly string[];
        readonly command: string;
        readonly cwd?: string;
        readonly env?: Record<string, string>;
      }) => unknown;
    };
    const client = new Client({ name: 'knowledge-base', version: '1.0.0' }, { capabilities: {} });
    await client.connect(
      new StdioClientTransport({
        args: serverArgs,
        command: binary,
        cwd: ensuredBackendCacheRoot(),
        env: Object.fromEntries(
          Object.entries({ ...Bun.env, ...backendChildEnvironment() }).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
      }),
    );
    return {
      callTool: async (name, args) =>
        fromSdkResult(await client.callTool({ arguments: args, name })),
      close: async () => {
        await client.close();
      },
    };
  } catch {
    return undefined;
  }
};

export const knowledgeBaseBackendBinary = (override?: string): string =>
  override ?? Bun.env.KNOWLEDGE_BASE_BACKEND_BINARY ?? 'codebase-memory-mcp';

/** Renders one backend operation as the CLI transport command specification. */
export const knowledgeBaseCliCommand = (
  call: KnowledgeBaseBackendCall,
  binary?: string,
): CommandSpec => ({
  args: [
    'cli',
    '--quiet',
    '--json',
    call.tool,
    ...Object.entries(call.args).flatMap(([name, value]) => [`--${name}`, String(value)]),
  ],
  command: binary ?? knowledgeBaseBackendBinary(),
  cwd: ensuredBackendCacheRoot(),
  environment: { ...backendChildEnvironment(), LOCAL_RAG_LOG_LEVEL: 'error' },
  ...(call.timeoutMs ? { timeoutMs: call.timeoutMs } : {}),
});

const mcpTransport = (client: McpClientLike): KnowledgeBaseTransport => ({
  call: (call) => client.callTool(call.tool, call.args, call.timeoutMs),
  close: async () => {
    try {
      await client.close();
    } catch {
      // Close failures are ignored so callers always settle.
    }
  },
  kind: 'mcp',
});

/** Parses one envelope line into a result, or undefined when the line is transport noise. */
const parseEnvelopeLine = (trimmed: string): KnowledgeBaseBackendResult | undefined => {
  try {
    const parsed = JSON.parse(trimmed) as {
      readonly content?: unknown;
      readonly isError?: unknown;
      readonly structuredContent?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || !('content' in parsed)) {
      return undefined;
    }
    const content = Array.isArray(parsed.content) ? parsed.content : [];
    return backendResult(
      content as ReadonlyArray<{ readonly text?: unknown }>,
      parsed.isError === true,
      parsed.structuredContent,
    );
  } catch {
    // A non-JSON line is transport noise; keep scanning.
    return undefined;
  }
};

/** Parses the raw MCP result envelope the CLI prints and the SDK returns. */
export const parseBackendEnvelope = (raw: string): KnowledgeBaseBackendResult => {
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) {
      continue;
    }
    const envelope = parseEnvelopeLine(trimmed);
    if (envelope) {
      return envelope;
    }
  }
  return { error: raw.trim() ? null : 'empty backend response', isError: false, text: raw };
};

const cliTransport = (executor: CommandExecutor, binary: string): KnowledgeBaseTransport => ({
  call: async (call) => {
    let executed: Awaited<ReturnType<CommandExecutor>>;
    try {
      executed = await executor(knowledgeBaseCliCommand(call, binary));
    } catch (error) {
      return {
        error: errorMessage(error),
        isError: true,
        text: '',
      };
    }
    const output = [executed.stdout, executed.stderr].filter(Boolean).join('\n');
    if (executed.code !== 0) {
      const envelope = parseBackendEnvelope(output);
      return envelope.isError
        ? envelope
        : { error: output || `Exit code ${executed.code}.`, isError: true, text: '' };
    }
    return parseBackendEnvelope(output);
  },
  close: async () => undefined,
  kind: 'cli',
});

/** Rejects every pending request because the backend closed the stdio connection. */
const rejectPendingWaiters = (
  pending: ReadonlyMap<number, { readonly reject: (error: Error) => void }>,
): void => {
  for (const waiter of [...pending.values()]) {
    waiter.reject(new Error('MCP server closed the connection.'));
  }
};

/** Settles one framed line, ignoring transport noise that is not JSON. */
const settleLine = (line: string, settle: (message: JsonRpcMessage) => boolean): void => {
  try {
    settle(JSON.parse(line) as JsonRpcMessage);
  } catch {
    // Ignore non-JSON server output.
  }
};

/** Frames one stdout chunk, settles every line it completes, and returns the new tail. */
const consumeChunk = (
  buffer: string,
  chunk: string,
  settle: (message: JsonRpcMessage) => boolean,
): string => {
  const framed = frameChunk(buffer, chunk);
  for (const line of framed.lines) {
    settleLine(line, settle);
  }
  return framed.buffer;
};

/** The zero-dependency stdio JSON-RPC client used when the SDK cannot be loaded. */
export const createBuiltinMcpClient = async (
  binary: string,
  serverArgs: readonly string[],
): Promise<McpClientLike | undefined> => {
  let server: ReturnType<typeof Bun.spawn> | undefined;
  try {
    server = Bun.spawn({
      cmd: [binary, ...serverArgs],
      cwd: ensuredBackendCacheRoot(),
      env: { ...Bun.env, ...backendChildEnvironment() },
      stderr: 'pipe',
      stdin: 'pipe',
      stdout: 'pipe',
    });
  } catch {
    return undefined;
  }
  const process = server;
  let nextMessageId = 0;
  const pending = new Map<
    number,
    { readonly reject: (error: Error) => void; readonly resolve: (value: unknown) => void }
  >();
  const settle = (message: JsonRpcMessage): boolean => {
    if (typeof message.id !== 'number') {
      return false;
    }
    const waiter = pending.get(message.id);
    if (!waiter) {
      return false;
    }
    pending.delete(message.id);
    if (message.error) {
      waiter.reject(new Error(String(message.error.message ?? 'MCP request failed.')));
    } else {
      waiter.resolve(message.result);
    }
    return true;
  };
  const pump = (async () => {
    const reader = (process.stdout as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer = consumeChunk(buffer, decoder.decode(value, { stream: true }), settle);
      }
    } catch {
      // A failed read still ends the connection for every pending request.
    } finally {
      rejectPendingWaiters(pending);
    }
  })();
  const writer = process.stdin as import('bun').FileSink;
  const request = async (
    method: string,
    args: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<unknown> => {
    const id = ++nextMessageId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      pending.set(id, {
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
        resolve: (value) => {
          clearTimeout(timeout);
          resolve(value);
        },
      });
      writer.write(
        new TextEncoder().encode(
          `${JSON.stringify({ id, jsonrpc: '2.0', method, params: args })}\n`,
        ),
      );
      writer.flush();
    });
  };
  try {
    await request(
      'initialize',
      {
        capabilities: {},
        clientInfo: { name: 'knowledge-base', version: '1.0.0' },
        protocolVersion: mcpProtocolVersion,
      },
      initializeTimeoutMs,
    );
    writer.write(
      new TextEncoder().encode(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
      ),
    );
    writer.flush();
  } catch {
    process.kill(9);
    return undefined;
  }
  return {
    callTool: async (name, args, timeoutMs) =>
      fromSdkResult(
        await request('tools/call', { arguments: args, name }, timeoutMs ?? defaultCallTimeoutMs),
      ),
    close: async () => {
      process.kill(9);
      await pump;
    },
  };
};

const listProjectsCall: KnowledgeBaseBackendCall = { args: {}, tool: 'list_projects' };

/** Creates one MCP client, mapping any construction failure to undefined. */
const createClientSafe = async (
  createClient: McpClientThunk,
): Promise<McpClientLike | undefined> => {
  try {
    return await createClient();
  } catch {
    return undefined;
  }
};

const defaultMcpClientFactory = (
  binary: string,
  serverArgs: readonly string[],
): readonly McpClientThunk[] => [
  () => createSdkMcpClient(binary, serverArgs),
  () => createBuiltinMcpClient(binary, serverArgs),
];

/** The receipt for a run where no backend route answered. */
const failedTransportProbe = (
  binary: string,
  probeError: string | null,
): KnowledgeBaseTransportProbe => ({
  attempt: {
    command: commandText(knowledgeBaseCliCommand(listProjectsCall, binary)),
    detail: `No backend transport answered: the MCP stdio route and the CLI route both failed (${
      probeError ?? 'no response'
    }).`,
    status: 'error',
    strategy: 'transport-probe',
  },
  transport: null,
});

/** The receipt for an available CLI transport. */
const foundCliTransportProbe = (
  binary: string,
  transport: KnowledgeBaseTransport,
): KnowledgeBaseTransportProbe => ({
  attempt: {
    command: commandText(knowledgeBaseCliCommand(listProjectsCall, binary)),
    detail: 'CLI transport answered list_projects after the MCP route was unavailable.',
    status: 'found',
    strategy: 'transport-probe',
  },
  transport,
});

/** The receipt for an available MCP stdio transport, forced or primary. */
const foundMcpTransportProbe = (
  binary: string,
  forced: boolean,
  transport: KnowledgeBaseTransport,
): KnowledgeBaseTransportProbe => ({
  attempt: {
    command: `${binary} (stdio MCP)`,
    detail: forced
      ? 'MCP stdio transport forced and available (list_projects answered).'
      : 'MCP stdio transport is primary and available (list_projects answered).',
    status: 'found',
    strategy: 'transport-probe',
  },
  transport,
});

/** The receipt for a forced MCP route that never answered. */
const missingMcpTransportProbe = (binary: string): KnowledgeBaseTransportProbe => ({
  attempt: {
    command: `${binary} (stdio MCP)`,
    detail: 'MCP transport forced but unavailable.',
    status: 'error',
    strategy: 'transport-probe',
  },
  transport: null,
});

/**
 * Runs the MCP client chain (SDK first, built-in stdio second) and returns the first
 * transport whose list_projects probe answers, or null when every candidate fails.
 */
const probeMcpClientChain = async (
  binary: string,
  serverArgs: readonly string[],
  factory: (binary: string, serverArgs: readonly string[]) => readonly McpClientThunk[],
): Promise<KnowledgeBaseTransport | null> => {
  for (const createClient of factory(binary, serverArgs)) {
    const client = await createClientSafe(createClient);
    if (!client) {
      continue;
    }
    try {
      const probe = await client.callTool(listProjectsCall.tool, listProjectsCall.args);
      if (!probe.isError) {
        return mcpTransport(client);
      }
    } catch {
      // The probe call failed; fall through to the next client or transport.
    }
    try {
      await client.close();
    } catch {
      // A failed client close never blocks the next transport candidate.
    }
  }
  return null;
};

/**
 * Probes the backend transports once per run: the MCP stdio transport is the primary route
 * (SDK client first, built-in stdio client second), the CLI transport is the second route,
 * and the staged literal fallback answers when no transport does. KNOWLEDGE_BASE_TRANSPORT_FORCE
 * keeps its override semantics: mcp restricts the probe to the MCP chain, cli to the CLI
 * route, and none disables the backend. The probe itself is the availability receipt.
 */
/** Runs the MCP route, or undefined when the CLI route takes over the probe. */
const probeMcpRoute = async (
  binary: string,
  options: KnowledgeBaseTransportOptions,
  forced: boolean,
): Promise<KnowledgeBaseTransportProbe | undefined> => {
  const mcp = await probeMcpClientChain(
    binary,
    options.serverArgs ?? [],
    options.mcpClientFactory ?? defaultMcpClientFactory,
  );
  if (mcp) {
    return foundMcpTransportProbe(binary, forced, mcp);
  }
  return forced ? missingMcpTransportProbe(binary) : undefined;
};

/** The receipt for a backend disabled by KNOWLEDGE_BASE_TRANSPORT_FORCE=none. */
const skippedTransportProbe = (binary: string): KnowledgeBaseTransportProbe => ({
  attempt: {
    command: `${binary} (stdio MCP / cli)`,
    detail: 'Skipped: transport disabled (KNOWLEDGE_BASE_TRANSPORT_FORCE=none).',
    status: 'skipped',
    strategy: 'transport-probe',
  },
  transport: null,
});

/**
 * Probes the backend transports once per run: the MCP stdio transport is the primary route
 * (SDK client first, built-in stdio client second), the CLI transport is the second route,
 * and the staged literal fallback answers when no transport does. KNOWLEDGE_BASE_TRANSPORT_FORCE
 * keeps its override semantics: mcp restricts the probe to the MCP chain, cli to the CLI
 * route, and none disables the backend. The probe itself is the availability receipt.
 */
export const probeKnowledgeBaseTransport = async (
  options: KnowledgeBaseTransportOptions = {},
): Promise<KnowledgeBaseTransportProbe> => {
  const binary = knowledgeBaseBackendBinary(options.binary);
  const executor = options.executor ?? bunExecutor;
  const force = options.force ?? Bun.env.KNOWLEDGE_BASE_TRANSPORT_FORCE;
  if (force === 'none') {
    return skippedTransportProbe(binary);
  }
  if (force !== 'cli') {
    const mcpRoute = await probeMcpRoute(binary, options, force === 'mcp');
    if (mcpRoute) {
      return mcpRoute;
    }
  }
  const cli = cliTransport(executor, binary);
  const probe = await cli.call(listProjectsCall);
  if (!probe.isError) {
    return foundCliTransportProbe(binary, cli);
  }
  return failedTransportProbe(binary, probe.error);
};

const backendStorePatterns = [`${homedir()}<backend-store>`, '<backend-store>'] as const;

/** Redacts backend storage paths so callers can never see or visit them. */
export const redactBackendStorePaths = (text: string): string => {
  let redacted = text;
  for (const pattern of backendStorePatterns) {
    redacted = redacted.split(pattern).join('<backend-store>');
  }
  return redacted;
};
