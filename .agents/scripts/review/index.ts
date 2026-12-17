/**
 * review/index.ts - The caller-facing CLI of the review skill.
 *
 * The caller names a session; this CLI gives it one port. `serve` starts the surface, `stop` and
 * `status` manage it, and `pair`, `payload`, `stale`, and `verify-reference` are the payload
 * utilities. A `serve` for a session that already has a listener returns that same port instead of
 * starting a second one, and every listener auto-stops after an idle window so a forgotten
 * session never becomes a zombie.
 *
 * What the session serves is its own business: `--routes` registers its own handlers (`/demo`,
 * `/report`, anything) beside the built-in item-review surface.
 */

import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import type { CommandBody, CommandDeclaration, ParsedInput } from '../../utils/cli/declaration.js';
import { runMain } from '../../utils/cli/index.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { bunExecutor, type CommandExecutor } from '../../utils/process.js';
import { readPayload, writePayload } from '../../utils/review/pairing.js';
import { sweepStaleness } from '../../utils/review/staleness.js';
import { type ChangeSet, collectChanges, renderChanges } from './changes.js';
import { referenceVerificationLine, verifyReferenceCopy } from './reference-copy.js';
import {
  artifactExtensions,
  loadManifest,
  type ReviewManifest,
  type ReviewRoute,
  type ReviewServerHandle,
  type ReviewServerOptions,
  startReviewServer,
} from './server.js';
import {
  type ClaimResult,
  claimReviewSession,
  processIsAlive,
  type ReviewSessionEntry,
  readReviewSession,
  releaseReviewSession,
  reviewSessionPath,
  sessionKeyOf,
  stopReviewSession,
} from './session.js';

/** The injectable boundaries of this CLI, so a test never binds a port or signals a process. */
export interface ReviewServerDependencies {
  readonly claimSession?: (path: string, entry: ReviewSessionEntry) => Promise<ClaimResult>;
  readonly cwd?: () => string;
  readonly env?: () => Readonly<Record<string, string | undefined>>;
  readonly executor?: CommandExecutor;
  readonly exitProcess?: (code: number) => void;
  readonly onSignal?: (signal: string, handler: () => Promise<void>) => void;
  readonly readSession?: (path: string) => Promise<ReviewSessionEntry | null>;
  readonly releaseSession?: (path: string, holder: ReviewSessionEntry) => Promise<boolean>;
  readonly serve?: (options: ReviewServerOptions) => Promise<ReviewServerHandle>;
  readonly signalProcess?: (pid: number, signal: string) => void;
  readonly stopServer?: (handle: ReviewServerHandle) => void;
  readonly stopSession?: (path: string) => Promise<{ stopped: boolean; url: string | null }>;
  readonly temporaryRoot?: () => string;
}

/** One caller-declared route, as JSON: method, path, and the body it answers with. */
interface RouteSpec {
  readonly body?: string;
  readonly contentType?: string;
  readonly file?: string;
  readonly json?: unknown;
  readonly method: string;
  readonly path: string;
}

/** How long `serve` waits with no request before stopping the surface itself. */
export const DEFAULT_IDLE_MINUTES = 30;

const ONE = 1;
const MINUTE_MS = 60 * 1000;

/** Walks one path, returning every file beneath it; a file path returns itself. */
const artifactsUnder = async (path: string): Promise<readonly string[]> => {
  const { readdir, stat } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const info = await stat(path);
  if (info.isFile()) {
    return [path];
  }
  const entries = await readdir(path, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => artifactsUnder(join(path, entry.name))));
  return nested.flat();
};

const bodyOf = (
  summary: string,
  positionals: string,
  arity: readonly [number, number],
  renderText: (data: unknown) => string,
  run: (input: ParsedInput) => unknown,
  options?: CommandBody<unknown>['options'],
): CommandBody<unknown> => ({
  arity,
  ...(options ? { options } : {}),
  positionals,
  renderText,
  run,
  summary,
});

const changesRun = (dependencies: ReviewServerDependencies, input: ParsedInput) => {
  const root = input.positionals[0] ?? '';
  if (!root.startsWith('/')) {
    throw new UsageError('The project root must be an absolute path.');
  }
  const from = input.values.from;
  const paths = input.values.paths;
  return collectChanges(
    {
      ...(typeof from === 'string' && from !== '' ? { from } : {}),
      paths: typeof paths === 'string' ? paths.split(',').filter((entry) => entry !== '') : [],
      root,
    },
    dependencies.executor ?? bunExecutor,
  );
};

const claimSlot = (
  dependencies: ReviewServerDependencies,
  path: string,
  entry: ReviewSessionEntry,
): Promise<ClaimResult> =>
  (
    dependencies.claimSession
    ?? ((target: string, claimed: ReviewSessionEntry) =>
      claimReviewSession(target, claimed, processIsAlive))
  )(path, entry);

const isRouteSpec = (value: unknown): value is RouteSpec => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const spec = value as Partial<RouteSpec>;
  return typeof spec.method === 'string' && typeof spec.path === 'string';
};

/** Wraps the parsed manifest so every property read re-stats the file and reloads it when the
 * manifest changed on disk - a regenerated manifest is picked up by the running review surface
 * without a restart. The reload is async: a request during the reload sees the previous parse. */
const liveManifest = (path: string, initial: ReviewManifest): ReviewManifest => {
  let cached: ReviewManifest = initial;
  let mtime = statSync(path).mtimeMs;
  let reloading = false;
  const maybeReload = (): void => {
    if (reloading) {
      return;
    }
    let current = mtime;
    try {
      current = statSync(path).mtimeMs;
    } catch {
      return;
    }
    if (current === mtime) {
      return;
    }
    reloading = true;
    void loadManifest(path)
      .then((fresh) => {
        cached = fresh;
        mtime = current;
      })
      .finally(() => {
        reloading = false;
      });
  };
  return new Proxy<ReviewManifest>(cached, {
    get: (_target, prop) => {
      maybeReload();
      return (cached as unknown as Record<string | symbol, unknown>)[prop];
    },
    has: (_target, prop) => {
      maybeReload();
      return prop in cached;
    },
  });
};

const minutesToMs = (value: unknown): number => {
  if (value === undefined) {
    return DEFAULT_IDLE_MINUTES * MINUTE_MS;
  }
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) {
    throw new UsageError('--idle-minutes must be a whole number of minutes.');
  }
  return Number.parseInt(value, 10) * MINUTE_MS;
};

const pairText = (data: unknown): string => {
  const report = data as { readonly artifact: string; readonly payloadPath: string };
  return `paired: ${report.artifact} -> ${report.payloadPath}`;
};

/** Reads one artifact's payload back out of its sidecar. */
const payloadRun = async (
  dependencies: ReviewServerDependencies,
  positionals: readonly string[],
): Promise<Readonly<Record<string, unknown>>> => {
  const [artifact = ''] = positionals;
  if (!artifact) {
    throw new UsageError('payload requires an artifact path.');
  }
  const resolved = resolve((dependencies.cwd ?? (() => process.cwd()))(), artifact);
  return { artifact: resolved, payload: await readPayload(resolved) };
};

const payloadText = (data: unknown): string => {
  const report = data as { readonly artifact: string; readonly payload: string | null };
  return report.payload ?? `no payload: ${report.artifact}`;
};

const portOf = (value: unknown): number | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) {
    throw new UsageError('--port must be a whole number.');
  }
  const port = Number.parseInt(value, 10);
  if (port < ONE || port > 65535) {
    throw new UsageError('--port must be between 1 and 65535.');
  }
  return port;
};

const readTextAt = async (path: string): Promise<string> => {
  const text = await readFile(path, 'utf8');
  if (text.trim().length === 0) {
    throw new UsageError('The payload file must not be blank.');
  }
  return text;
};

/** Writes one artifact's payload sidecar beside the artifact. */
const pairRun = async (
  dependencies: ReviewServerDependencies,
  positionals: readonly string[],
): Promise<Readonly<Record<string, unknown>>> => {
  const [artifact = '', payloadPath = ''] = positionals;
  if (!artifact || !payloadPath) {
    throw new UsageError('pair requires an artifact path and a payload file path.');
  }
  const cwd = (dependencies.cwd ?? (() => process.cwd()))();
  const payload = await readTextAt(resolve(cwd, payloadPath));
  const pair = await writePayload(resolve(cwd, artifact), payload);
  return { artifact: pair.artifact, payloadPath: pair.payloadPath };
};

const releaseClaim = (
  dependencies: ReviewServerDependencies,
  path: string,
  holder: ReviewSessionEntry,
): Promise<boolean> =>
  (
    dependencies.releaseSession
    ?? ((target: string, entry: ReviewSessionEntry) => releaseReviewSession(target, entry))
  )(path, holder);

/** Turns a declared route file into handlers the session's server can mount. */
export const routesFromSpec = async (
  routesPath: string,
  cwd: string,
): Promise<readonly ReviewRoute[]> => {
  const parsed: unknown = JSON.parse(await readFile(resolve(cwd, routesPath), 'utf8'));
  if (!Array.isArray(parsed)) {
    throw new UsageError('A routes file declares a JSON array of routes.');
  }
  if (!parsed.every(isRouteSpec)) {
    throw new UsageError('Every route declares a method and a path.');
  }
  return (parsed as readonly RouteSpec[]).map((spec) => ({
    handler: async () => {
      if (spec.json !== undefined) {
        return Response.json(spec.json);
      }
      if (spec.file !== undefined) {
        const bytes = await readFile(resolve(cwd, spec.file));
        return new Response(bytes, {
          headers: { 'content-type': spec.contentType ?? 'application/octet-stream' },
        });
      }
      return new Response(spec.body ?? '', {
        headers: { 'content-type': spec.contentType ?? 'text/plain; charset=utf-8' },
      });
    },
    method: spec.method.toUpperCase(),
    path: spec.path,
  }));
};

const runningSession = async (
  dependencies: ReviewServerDependencies,
  path: string,
): Promise<ReviewSessionEntry | null> =>
  (dependencies.readSession ?? ((target: string) => readReviewSession(target, processIsAlive)))(
    path,
  );

const serveText = (data: unknown): string => {
  const report = data as Readonly<Record<string, unknown>>;
  return [
    `Session ${String(report.sessionId)}: port ${String(report.port)}`,
    `Review surface: ${String(report.url)}`,
    `State file: ${String(report.stateFile)}`,
    `Idle auto-stop: ${String(report.idleMinutes)} minutes`,
    String(report.reminder),
  ].join('\n');
};

/** The session this command acts on: an explicit id, the harness session, or the local session. */
const sessionIdOf = (
  dependencies: ReviewServerDependencies,
  positionals: readonly string[],
): string => {
  const explicit = positionals[0];
  if (explicit !== undefined && explicit.length > 0) {
    return explicit;
  }
  const env = (dependencies.env ?? (() => process.env))();
  return env.DSH_SESSION_ID ?? env.TRIAGE_REVIEW_SESSION ?? 'local';
};

const sessionPathFor = (dependencies: ReviewServerDependencies, input: ParsedInput): string => {
  const explicit = input.positionals[0];
  const key =
    explicit !== undefined && explicit.length > 0
      ? sessionKeyOf({ TRIAGE_REVIEW_SESSION: explicit })
      : sessionKeyOf((dependencies.env ?? (() => process.env))());
  return reviewSessionPath(key, (dependencies.temporaryRoot ?? tmpdir)());
};

/** Sweeps artifacts against their generator and reports every stale one. */
const staleRun = async (
  dependencies: ReviewServerDependencies,
  positionals: readonly string[],
): Promise<Readonly<Record<string, unknown>>> => {
  const [generator = '', ...paths] = positionals;
  if (!generator || paths.length === 0) {
    throw new UsageError(
      'stale requires a generator path and at least one artifact path or directory.',
    );
  }
  const cwd = (dependencies.cwd ?? (() => process.cwd()))();
  const artifacts = (
    await Promise.all(paths.map((path) => artifactsUnder(resolve(cwd, path))))
  ).flat();
  const report = await sweepStaleness({ artifacts, generators: [resolve(cwd, generator)] });
  return {
    fresh: report.fresh,
    stale: report.stale,
    totals: {
      artifacts: report.entries.length,
      fresh: report.fresh.length,
      stale: report.stale.length,
    },
  };
};

const staleText = (data: unknown): string => {
  const report = data as { readonly stale: readonly string[] };
  if (report.stale.length === 0) {
    return 'stale: none - every artifact carries a payload newer than its generator';
  }
  return `stale: ${String(report.stale.length)}\n${report.stale.join('\n')}`;
};

/** Reports one session's listener, or a free port. */
const statusRun = async (
  dependencies: ReviewServerDependencies,
  input: ParsedInput,
): Promise<Readonly<Record<string, unknown>>> => {
  const sessionPath = sessionPathFor(dependencies, input);
  const existing = await runningSession(dependencies, sessionPath);
  return { session: existing, sessionFile: sessionPath };
};

const statusText = (data: unknown): string => {
  const report = data as { readonly session: ReviewSessionEntry | null };
  return report.session === null
    ? 'status: no review server for this session'
    : `status: ${report.session.url} (pid ${report.session.pid}, state ${report.session.stateFile})`;
};

const stopClaimedServer = async (
  dependencies: ReviewServerDependencies,
  handle: ReviewServerHandle,
): Promise<void> => {
  const stop = dependencies.stopServer ?? ((running: ReviewServerHandle) => running.stop());
  stop(handle);
};

/** Claims this session's single slot, then reports what the caller needs: the port and the state file. */
const claimAndReport = async (input: {
  readonly dependencies: ReviewServerDependencies;
  readonly handle: ReviewServerHandle;
  readonly idleShutdownMs: number;
  readonly input: ParsedInput;
  readonly manifest: ReviewManifest | undefined;
  readonly sessionId: string;
  readonly stateFile: string;
}): Promise<Readonly<Record<string, unknown>>> => {
  const { dependencies, handle, manifest, sessionId, stateFile } = input;
  const idleMinutes = Math.round(input.idleShutdownMs / MINUTE_MS);
  const reminder = 'Tell the agent to stop the server when you are done reviewing.';
  const sessionPath = sessionPathFor(dependencies, input.input);
  if (!handle.bound) {
    return {
      artifacts: 0,
      extensions: {},
      idleMinutes,
      joined: true,
      port: handle.port,
      reminder,
      routes: [],
      sessionFile: sessionPath,
      sessionId,
      stateFile: handle.stateFile,
      url: handle.url,
    };
  }
  const entry: ReviewSessionEntry = {
    pid: process.pid,
    port: handle.port,
    startedAt: new Date().toISOString(),
    stateFile,
    url: handle.url,
  };
  const claim = await claimSlot(dependencies, sessionPath, entry);
  if (!claim.claimed) {
    await stopClaimedServer(dependencies, handle);
    throw new UsageError(
      `Another process holds session ${sessionId} at ${claim.existing.url}; stop it first.`,
    );
  }
  const shutdown = async (): Promise<void> => {
    await stopClaimedServer(dependencies, handle);
    await releaseClaim(dependencies, sessionPath, entry);
    const exit = dependencies.exitProcess ?? ((code: number) => process.exit(code));
    exit(0);
  };
  const onSignal =
    dependencies.onSignal
    ?? ((signal: string, handler: () => Promise<void>) => {
      process.on(signal, handler);
    });
  onSignal('SIGINT', shutdown);
  onSignal('SIGTERM', shutdown);
  return {
    artifacts: manifest === undefined ? 0 : Object.keys(manifest.items).length,
    extensions: manifest === undefined ? {} : artifactExtensions(manifest),
    idleMinutes,
    joined: false,
    port: handle.port,
    reminder,
    routes: handle.routes.map((route) => `${route.method} ${route.path}`),
    sessionFile: sessionPath,
    sessionId,
    stateFile,
    url: handle.url,
  };
};

/** Starts the review surface for one session, recording its single port. */
const serveRun = async (
  dependencies: ReviewServerDependencies,
  input: ParsedInput,
): Promise<Readonly<Record<string, unknown>>> => {
  const cwd = (dependencies.cwd ?? (() => process.cwd()))();
  const sessionId = sessionIdOf(dependencies, input.positionals);
  const manifestPath = input.positionals[1];
  const manifest =
    manifestPath === undefined
      ? undefined
      : liveManifest(resolve(cwd, manifestPath), await loadManifest(resolve(cwd, manifestPath)));
  const stateFile =
    typeof input.values.state === 'string'
      ? resolve(cwd, input.values.state)
      : manifestPath === undefined
        ? resolve(cwd, `${sessionId}.review-state.json`)
        : `${resolve(cwd, manifestPath)}.review-state.json`;
  const routes =
    typeof input.values.routes === 'string' ? await routesFromSpec(input.values.routes, cwd) : [];
  const idleShutdownMs = minutesToMs(input.values['idle-minutes']);
  const start =
    dependencies.serve ?? ((options: ReviewServerOptions) => startReviewServer(options));
  const handle = await start({
    idleShutdownMs,
    ...(manifest === undefined ? {} : { manifest }),
    port: portOf(input.values.port),
    routes,
    sessionId,
    stateFile,
  });
  return claimAndReport({
    dependencies,
    handle,
    idleShutdownMs,
    input,
    manifest,
    sessionId,
    stateFile,
  });
};

/** Stops one session's listener and releases its port. */
const stopRun = async (
  dependencies: ReviewServerDependencies,
  input: ParsedInput,
): Promise<Readonly<Record<string, unknown>>> => {
  const sessionPath = sessionPathFor(dependencies, input);
  const stop = dependencies.stopSession ?? ((target: string) => stopReviewSession(target));
  const result = await stop(sessionPath);
  return { released: result.stopped, sessionFile: sessionPath, ...result };
};

const stopText = (data: unknown): string => {
  const report = data as { readonly released: boolean; readonly url: string | null };
  return report.released
    ? `stopped: ${String(report.url)}`
    : 'stopped: no review server was running for this session';
};

/** Verifies one local reference copy against its source. */
const verifyReferenceRun = async (
  dependencies: ReviewServerDependencies,
  positionals: readonly string[],
): Promise<Readonly<Record<string, unknown>>> => {
  const [copy = '', source = ''] = positionals;
  if (!copy || !source) {
    throw new UsageError('verify-reference requires a copy path and a source path.');
  }
  const cwd = (dependencies.cwd ?? (() => process.cwd()))();
  const verification = await verifyReferenceCopy(resolve(cwd, copy), resolve(cwd, source));
  return { ...verification, line: referenceVerificationLine(verification) };
};

const verifyReferenceText = (data: unknown): string => (data as { readonly line: string }).line;

export const createCommand = (
  overrides: Partial<ReviewServerDependencies> = {},
): CommandDeclaration<unknown> => {
  const dependencies: ReviewServerDependencies = { ...overrides };
  return {
    commands: {
      changes: bodyOf(
        'Collect the change set of a review: the uncommitted work, or everything since a base commit.',
        '<project-root>',
        [ONE, ONE],
        (data) => renderChanges(data as ChangeSet),
        (input) => changesRun(dependencies, input),
        {
          from: {
            description: 'A base commit or reference; default is the uncommitted work.',
            type: 'string',
          },
          paths: { description: 'Comma-separated paths to limit the change set.', type: 'string' },
        },
      ),
      pair: bodyOf(
        'Write an artifact payload sidecar beside the artifact.',
        '<artifact> <payload-file>',
        [2, 2],
        pairText,
        (input) => pairRun(dependencies, input.positionals),
      ),
      payload: bodyOf(
        'Read an artifact payload back out of its sidecar.',
        '<artifact>',
        [ONE, ONE],
        payloadText,
        (input) => payloadRun(dependencies, input.positionals),
      ),
      serve: bodyOf(
        'Start the review surface for one session; the session id owns the port.',
        '<session-id> [manifest.json]',
        [ONE, 2],
        serveText,
        (input) => serveRun(dependencies, input),
        {
          'idle-minutes': {
            description: `Minutes of silence before the surface stops itself (default ${DEFAULT_IDLE_MINUTES}, 0 disables).`,
            type: 'string',
          },
          port: {
            description: 'Fixed port; the default derives one from the session id.',
            type: 'string',
          },
          routes: { description: 'JSON file of routes this session serves.', type: 'string' },
          state: {
            description: 'State file path; the default sits beside the manifest.',
            type: 'string',
          },
        },
      ),
      stale: bodyOf(
        'Report artifacts whose payload predates their generator.',
        '<generator> <artifact-or-directory...>',
        [2, Number.POSITIVE_INFINITY],
        staleText,
        (input) => staleRun(dependencies, input.positionals),
      ),
      status: bodyOf(
        'Report the review server one session is running.',
        '[session-id]',
        [0, ONE],
        statusText,
        (input) => statusRun(dependencies, input),
      ),
      stop: bodyOf(
        'Stop one session review server and release its port.',
        '[session-id]',
        [0, ONE],
        stopText,
        (input) => stopRun(dependencies, input),
      ),
      'verify-reference': bodyOf(
        'Verify a local reference copy is byte-identical to its source.',
        '<copy> <source>',
        [2, 2],
        verifyReferenceText,
        (input) => verifyReferenceRun(dependencies, input.positionals),
      ),
    },
    script: 'scripts/review/index.ts',
    summary:
      'Review CLI: changes collects a change set; serve, stop, status, pair, payload, stale and verify-reference run the review surface.',
  };
};

export const command = createCommand();

void runMain(command, import.meta.main);
