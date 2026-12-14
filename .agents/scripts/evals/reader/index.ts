import { mkdir, rename, symlink } from 'node:fs/promises';
import { homedir, totalmem } from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { agentsRootOf } from '../../../utils/agents-root.js';
import type {
  CommandBody,
  CommandDeclaration,
  ParsedInput,
} from '../../../utils/cli/declaration.js';
import { CliError } from '../../../utils/cli/errors.js';
import { runMain } from '../../../utils/cli/index.js';
import { loadTokenCounter, type TokenizerLibrary } from '../gate/tokens.js';
import { NO_ANSWER, parseAnswer } from './answer.js';
import { parseAnswerArguments } from './answer-arguments.js';
import { type BatchHooks, type BatchOutcome, runBatch } from './batch.js';
import { READER_REASONS } from './exit-reasons.js';
import { answerThroughHost } from './host-client.js';
import { connectHost } from './host-connection.js';
import { checkMemory, type InstanceSizing, instanceSizing, planFor } from './memory.js';
import { retainReader, withReaderSession } from './pool.js';
import { type PreflightDeps, preflight, type Rejection } from './preflight.js';
import {
  ROUTER_SELECTION_MAX_NEW_TOKENS,
  routerDiagnosisMessages,
  routerSelectionMessages,
  SUGGEST_MAX_NEW_TOKENS,
  suggestionMessages,
  validateDocumentSuggestion,
} from './suggestions.js';
import {
  KV_CAPACITY_GLOBAL,
  VENDORED_BUNDLE_PATH,
  VENDORED_BUNDLE_SHA256,
} from './vendor-bundle.js';

export { NO_ANSWER, optionTextFor, parseAnswer } from './answer.js';
export { isNoAdapterFailure, READER_REASONS } from './exit-reasons.js';
export {
  ROUTER_SELECTION_INSTRUCTIONS,
  ROUTER_SELECTION_MAX_NEW_TOKENS,
  ROUTER_SUGGEST_INSTRUCTIONS,
  routerDiagnosisMessages,
  routerSelectionMessages,
  SUGGEST_INSTRUCTIONS,
  SUGGEST_MAX_NEW_TOKENS,
  suggestionMessages,
  validateDocumentSuggestion,
} from './suggestions.js';
export {
  KV_CAPACITY_GLOBAL,
  VENDORED_BUNDLE_PATH,
  VENDORED_BUNDLE_SHA256,
} from './vendor-bundle.js';

export interface ChatMessage {
  readonly content: string;
  readonly role: 'system' | 'user';
}

export interface FetchedFile {
  readonly oid: string;
  readonly path: string;
  readonly sha256?: string;
  readonly size: number;
}

type FetchFunction = (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>;

type GpuEntry = { readonly requestAdapter: () => Promise<unknown> };

export interface LocalFile {
  readonly body: (start?: number, end?: number) => BodyInit;
  readonly size: number;
}

export interface ModelHandle {
  readonly dispose?: () => Promise<void> | void;
  readonly encodePrompt: (messages: readonly ChatMessage[]) => readonly number[];
  readonly generate: (
    messages: readonly ChatMessage[],
    options: { readonly maxNewTokens: number },
  ) => AsyncIterable<{ readonly text: string }>;
  readonly warmup: () => Promise<void>;
}

type ModelLoader = {
  readonly load: (
    repository: null,
    options: { readonly fetch: FetchFunction },
  ) => Promise<ModelHandle>;
};

export interface Provenance {
  readonly blobs: readonly string[];
  readonly bundleSha256: string;
  readonly modelRevision: string;
}

interface QueryTiming {
  readonly firstTokenMs: number;
  readonly totalMs: number;
}

export interface ReaderBundle {
  readonly document: string;
  readonly instructions: string;
  // Present for a skill-router bundle: the catalog names an answer must come from.
  readonly names?: readonly string[];
  readonly prompts: readonly ReaderPrompt[];
}

export interface ReaderDependencies {
  readonly assignGlobals: (globals: object) => void;
  // Opens a client connection to a model host; the embedded path never calls it.
  readonly connectHost?: (socketPath: string) => Promise<ReaderHostClient>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly exists: (path: string) => Promise<boolean>;
  readonly fetch: FetchFunction;
  readonly hashFile: (path: string, algorithm: 'git-sha1' | 'sha256') => Promise<string>;
  readonly hashText: (text: string) => string;
  readonly home: string;
  readonly importSource: (source: string) => Promise<{ readonly Gemma4Mobile: ModelLoader }>;
  readonly importTokenizers: () => Promise<TokenizerLibrary>;
  readonly importWebgpu: () => Promise<WebgpuModule>;
  readonly installNavigatorGpu: (gpu: GpuEntry) => void;
  readonly log: (message: string) => void;
  readonly mkdir: (path: string) => Promise<void>;
  readonly now: () => number;
  readonly openLocalFile: (path: string) => Promise<LocalFile | undefined>;
  readonly readText: (path: string) => Promise<string>;
  readonly readVendoredBundle: () => Promise<string>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly symlink: (target: string, link: string) => Promise<void>;
  readonly totalMemory: () => number;
  readonly writeBody: (path: string, body: Response) => Promise<void>;
  readonly writeText: (path: string, content: string) => Promise<void>;
}

export interface ReaderFailure {
  readonly expected: string;
  readonly given: string;
  readonly id: string;
  readonly query: string;
  readonly rawReply?: string;
}

export interface ReaderHostClient {
  readonly close: () => Promise<void>;
  readonly request: (frame: unknown) => Promise<unknown>;
}

export interface ReaderPrompt {
  readonly query: string;
  readonly query_id: string;
  readonly run: number;
}

interface RepoPlan {
  readonly files: readonly FetchedFile[];
  readonly id: string;
  readonly sha: string;
}

interface TreeEntry {
  readonly lfs?: { readonly oid: string };
  readonly oid: string;
  readonly path: string;
  readonly size: number;
  readonly type: string;
}

type WebgpuModule = {
  readonly create: (options: string[]) => GpuEntry;
  readonly globals: object;
};

export const EXIT_CODES = {
  answered: 0,
  failure: 1,
  integrity: 3,
  missingDependency: 4,
  noAdapter: 2,
  rejected: 6,
  tooLong: 5,
};

export const MODEL_ID = 'google/gemma-4-E2B-it-qat-mobile-transformers';
export const MAX_NEW_TOKENS = 16;
export const ROUTER_MAX_NEW_TOKENS = ROUTER_SELECTION_MAX_NEW_TOKENS;
// Bump when the router prompt shape or answer parsing changes; activation receipts record it.
export const ROUTER_VERSION = 'router-v7';
// Bump when the document prompt, answer format, parser, or decoding options change.
export const DOCUMENT_READER_VERSION = 'reader-v11';
export const NO_SKILL_ANSWER = 'NO_SKILL';
export const UNPARSEABLE_ROUTE = 'UNPARSEABLE';
// Pinned so every machine reads the same weights; the instruction gate records this in its receipts.
export const MODEL_REVISION =
  // biome-ignore lint/security/noSecrets: a public git revision, not a secret
  'dd693ff40353f057ca5f07e945ad867f4afbf2ec';
// Retained as the shared-reader component of routing fingerprints.
export const READER_VERSION = 'reader-v1';
export const MAX_CONTEXT_TOKENS = 131072;
export const MIN_CONTEXT_TOKENS = 8192;
export const PLAN_FILE = 'objective-reader-plan.json';

const HUB = 'https://huggingface.co';

export class ReaderError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number) {
    super(message);
    this.exitCode = exitCode;
  }
}

export const buildMessages = (
  instructions: string,
  document: string,
  query: string,
): readonly ChatMessage[] => [
  { content: `${instructions}\n\nDocument:\n${document}`, role: 'system' },
  { content: query, role: 'user' },
];

export const cacheRootOf = (
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string => path.join(env.HF_HOME ?? path.join(home, '.cache', 'huggingface'), 'hub');

const catalogDocument = (catalog: readonly { description: string; name: string }[]): string =>
  `Skill catalog:\n${catalog.map(({ description, name }) => `- ${name}: ${description}`).join('\n')}`;

const completeText = async (
  model: ModelHandle,
  messages: readonly ChatMessage[],
  maxNewTokens: number,
): Promise<string> => {
  let text = '';
  for await (const chunk of model.generate(messages, { maxNewTokens })) {
    text = chunk.text;
  }
  return text.trim();
};

export const createLocalFetch =
  (snapshotDir: string, openLocalFile: ReaderDependencies['openLocalFile']): FetchFunction =>
  async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    const match = new URL(request.url).pathname.match(/\/resolve\/[^/]+\/(.+)$/u);
    const local = match?.[1]
      ? await openLocalFile(path.join(snapshotDir, decodeURIComponent(match[1])))
      : undefined;
    if (!local) {
      return new Response('not found', { status: 404 });
    }
    const headers: Record<string, string> = { 'accept-ranges': 'bytes', etag: '"local"' };
    const range = request.headers.get('range')?.match(/bytes=(\d+)-(\d*)/u);
    if (request.method === 'HEAD') {
      return new Response(null, { headers: { ...headers, 'content-length': String(local.size) } });
    }
    if (!range) {
      return new Response(local.body(), {
        headers: { ...headers, 'content-length': String(local.size) },
      });
    }
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : local.size - 1;
    return new Response(local.body(start, end + 1), {
      headers: {
        ...headers,
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${local.size}`,
      },
      status: 206,
    });
  };

const detailOf = (error: unknown): string =>
  error instanceof Error ? `${error.name} ${error.message}` : String(error);

const fileOf = (entry: TreeEntry): FetchedFile => ({
  oid: entry.oid,
  path: entry.path,
  ...(entry.lfs ? { sha256: entry.lfs.oid } : {}),
  size: entry.size,
});

export const installGpu = async (deps: ReaderDependencies): Promise<void> => {
  let webgpu: WebgpuModule;
  try {
    webgpu = await deps.importWebgpu();
  } catch {
    throw new ReaderError(
      'The webgpu package is missing; run `bun add webgpu` in the agents root.',
      EXIT_CODES.missingDependency,
    );
  }
  deps.assignGlobals(webgpu.globals);
  const gpu = webgpu.create([]);
  const adapter = await gpu.requestAdapter().catch(() => null);
  if (!adapter) {
    throw new ReaderError(
      'No GPU adapter is available; this process is probably sandboxed. Run this one command outside the sandbox.',
      EXIT_CODES.noAdapter,
    );
  }
  deps.installNavigatorGpu(gpu);
};

const isCatalog = (value: unknown): value is readonly { description: string; name: string }[] =>
  Array.isArray(value)
  && value.length > 0
  && value.every(
    (entry: { description?: unknown; name?: unknown } | null) =>
      typeof entry?.name === 'string' && typeof entry.description === 'string',
  );

export const isCertificateError = (error: unknown): boolean =>
  /cert|issuer|self.signed/iu.test(detailOf(error));

export const createRetryingFetch =
  (baseFetch: FetchFunction, loadCa: () => readonly string[]): FetchFunction =>
  async (input, init) => {
    try {
      return await baseFetch(input, init);
    } catch (error) {
      if (!isCertificateError(error)) {
        throw error;
      }
      return baseFetch(input, { ...init, tls: { ca: loadCa() } } as RequestInit);
    }
  };

export const defaultDependencies = (): ReaderDependencies => ({
  assignGlobals: (globals) => {
    Object.assign(globalThis, globals);
  },
  connectHost,
  env: process.env,
  exists: (target) => Bun.file(target).exists(),
  fetch: createRetryingFetch(fetch, () => [
    ...tls.getCACertificates('default'),
    ...tls.getCACertificates('system'),
  ]),
  hashFile: async (target, algorithm) => {
    const hasher = new Bun.CryptoHasher(algorithm === 'sha256' ? 'sha256' : 'sha1');
    if (algorithm === 'git-sha1') {
      hasher.update(`blob ${Bun.file(target).size}\0`);
    }
    for await (const chunk of Bun.file(target).stream()) {
      hasher.update(chunk);
    }
    return hasher.digest('hex');
  },
  hashText: (text) => new Bun.CryptoHasher('sha256').update(text).digest('hex'),
  home: homedir(),
  importSource: (source) =>
    import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))),
  importTokenizers: () => import('@huggingface/tokenizers'),
  importWebgpu: () => import('webgpu'),
  installNavigatorGpu: (gpu) => {
    Object.defineProperty(globalThis.navigator, 'gpu', { configurable: true, value: gpu });
  },
  log: (message) => console.error(`[objective-reader] ${message}`),
  mkdir: async (target) => {
    await mkdir(target, { recursive: true });
  },
  now: () => performance.now(),
  openLocalFile: async (target) => {
    const file = Bun.file(target);
    return (await file.exists())
      ? {
          body: (start, end) => (start === undefined ? file : file.slice(start, end)),
          size: file.size,
        }
      : undefined;
  },
  readText: (target) => Bun.file(target).text(),
  readVendoredBundle: async () =>
    new TextDecoder().decode(
      Bun.gunzipSync(
        await Bun.file(path.join(agentsRootOf(import.meta.dir), VENDORED_BUNDLE_PATH)).bytes(),
      ),
    ),
  rename,
  symlink: async (target, link) => {
    await symlink(target, link);
  },
  totalMemory: () => totalmem(),
  writeBody: async (target, body) => {
    await Bun.write(target, body);
  },
  writeText: async (target, content) => {
    await Bun.write(target, content);
  },
});

export const kvCapacityFor = (bundle: ReaderBundle): number => {
  const longestQuery = Math.max(0, ...bundle.prompts.map(({ query }) => query.length));
  const characters = bundle.instructions.length + bundle.document.length + longestQuery;
  const tokens = Math.ceil(characters / 2.5) + 512;
  return Math.min(
    MAX_CONTEXT_TOKENS,
    Math.max(MIN_CONTEXT_TOKENS, Math.ceil(tokens / 1024) * 1024),
  );
};

const linkIntoSnapshot = async (
  deps: ReaderDependencies,
  snapshotDir: string,
  blobName: string,
  file: FetchedFile,
): Promise<void> => {
  const link = path.join(snapshotDir, file.path);
  if (await deps.exists(link)) {
    return;
  }
  await deps.mkdir(path.dirname(link));
  await deps.symlink(
    path.relative(path.dirname(link), path.join(snapshotDir, '..', '..', 'blobs', blobName)),
    link,
  );
};

const loadModel = async (
  deps: ReaderDependencies,
  snapshotDir: string,
  bundle: ReaderBundle,
  capacity: number,
): Promise<{ readonly capacity: number; readonly model: ModelHandle; readonly needed: number }> => {
  const source = await deps.readVendoredBundle();
  if (deps.hashText(source) !== VENDORED_BUNDLE_SHA256) {
    throw new ReaderError(
      `The vendored runtime bundle does not match its pinned sha256; restore ${VENDORED_BUNDLE_PATH}.`,
      EXIT_CODES.integrity,
    );
  }
  await checkMemory(deps, snapshotDir, capacity);
  deps.assignGlobals({ [KV_CAPACITY_GLOBAL]: capacity });
  const { Gemma4Mobile } = await deps.importSource(source);
  const model = await Gemma4Mobile.load(null, {
    fetch: createLocalFetch(snapshotDir, deps.openLocalFile),
  });
  const longestQuery = bundle.prompts.reduce(
    (longest, { query }) => (query.length > longest.length ? query : longest),
    '',
  );
  const needed =
    model.encodePrompt(buildMessages(bundle.instructions, bundle.document, longestQuery)).length
    + MAX_NEW_TOKENS;
  if (needed > capacity) {
    await model.dispose?.();
    throw new ReaderError(
      `The document needs ${needed} tokens but the context capacity is ${capacity} (model limit ${MAX_CONTEXT_TOKENS}).`,
      EXIT_CODES.tooLong,
    );
  }
  return { capacity, model, needed };
};

export const mapNetworkError = (error: unknown, url: string): ReaderError => {
  const host = new URL(url).host;
  if (isCertificateError(error)) {
    return new ReaderError(
      `Certificate failure reaching ${host} even with the system trust store; set NODE_EXTRA_CA_CERTS to the CA bundle.`,
      EXIT_CODES.failure,
    );
  }
  return new ReaderError(`Network failure reaching ${host}.`, EXIT_CODES.failure);
};

const downloadBlob = async (
  deps: ReaderDependencies,
  url: string,
  blobPath: string,
): Promise<void> => {
  let response: Response;
  try {
    response = await deps.fetch(url);
  } catch (error) {
    throw mapNetworkError(error, url);
  }
  if (!response.ok) {
    throw new ReaderError(
      `Download from ${new URL(url).host} failed with status ${response.status}.`,
      EXIT_CODES.failure,
    );
  }
  await deps.writeBody(`${blobPath}.incomplete`, response);
};

const getJson = async <Value>(
  fetcher: FetchFunction,
  url: string,
  fetchOptions?: RequestInit,
): Promise<Value> => {
  let response: Response;
  try {
    response = await fetcher(url, fetchOptions);
  } catch (error) {
    throw mapNetworkError(error, url);
  }
  if (!response.ok) {
    throw new ReaderError(
      `Request to ${new URL(url).host} failed with status ${response.status}.`,
      EXIT_CODES.failure,
    );
  }
  return (await response.json()) as Value;
};

const normalizedSkillLabel = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/gu, '-');

export const parseBundle = (content: string, sourcePath: string): ReaderBundle => {
  let parsed: (Partial<ReaderBundle> & { catalog?: unknown }) | null;
  try {
    parsed = JSON.parse(content) as (Partial<ReaderBundle> & { catalog?: unknown }) | null;
  } catch {
    throw new ReaderError(`${sourcePath} is not valid JSON.`, EXIT_CODES.failure);
  }
  if (typeof parsed?.instructions !== 'string' || !Array.isArray(parsed.prompts)) {
    throw new ReaderError(
      `${sourcePath} is not a document or router bundle with instructions and prompts.`,
      EXIT_CODES.failure,
    );
  }
  if (isCatalog(parsed.catalog)) {
    return {
      document: catalogDocument(parsed.catalog),
      instructions: parsed.instructions,
      names: parsed.catalog.map(({ name }) => name),
      prompts: parsed.prompts,
    };
  }
  if (typeof parsed.document !== 'string') {
    throw new ReaderError(
      `${sourcePath} is not a document or router bundle with a document or a catalog.`,
      EXIT_CODES.failure,
    );
  }
  return { document: parsed.document, instructions: parsed.instructions, prompts: parsed.prompts };
};

export const parseFailures = (content: string, sourcePath: string): readonly ReaderFailure[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ReaderError(`${sourcePath} is not valid JSON.`, EXIT_CODES.failure);
  }
  const valid =
    Array.isArray(parsed)
    && parsed.every(
      (entry: Partial<ReaderFailure> | null) =>
        ['expected', 'given', 'id', 'query'].every(
          (key) => typeof entry?.[key as keyof ReaderFailure] === 'string',
        )
        && (entry?.rawReply === undefined || typeof entry.rawReply === 'string'),
    );
  if (!valid) {
    throw new ReaderError(
      `${sourcePath} must be an array of objects with id, query, expected, and given.`,
      EXIT_CODES.failure,
    );
  }
  return parsed as readonly ReaderFailure[];
};

// Accept one normalized label only; a name mentioned in answer-style prose is not a route.
export const parseSkillName = (reply: string, names: readonly string[]): string => {
  const trimmed = reply.trim();
  if (/[\r\n]/u.test(trimmed)) {
    return UNPARSEABLE_ROUTE;
  }
  const answer = normalizedSkillLabel(trimmed);
  if (answer === normalizedSkillLabel(NO_SKILL_ANSWER)) {
    return NO_SKILL_ANSWER;
  }
  return names.find((name) => normalizedSkillLabel(name) === answer) ?? UNPARSEABLE_ROUTE;
};

const answerQuery = async (
  model: ModelHandle,
  bundle: ReaderBundle,
  query: string,
  now: () => number,
): Promise<{ readonly letter: string; readonly raw: string; readonly timing: QueryTiming }> => {
  const started = now();
  let firstTokenMs: number | undefined;
  let text = '';
  const messages = bundle.names
    ? routerSelectionMessages(bundle.document, query)
    : buildMessages(bundle.instructions, bundle.document, query);
  for await (const chunk of model.generate(messages, {
    maxNewTokens: bundle.names ? ROUTER_MAX_NEW_TOKENS : MAX_NEW_TOKENS,
  })) {
    firstTokenMs ??= now() - started;
    text = chunk.text;
  }
  const totalMs = now() - started;
  const letter = bundle.names ? parseSkillName(text, bundle.names) : parseAnswer(text, query);
  return { letter, raw: text, timing: { firstTokenMs: firstTokenMs ?? totalMs, totalMs } };
};

// Decoding is greedy, so every run of one query yields the same reply: ask each query once.
export const answerAll = async (
  model: ModelHandle,
  bundle: ReaderBundle,
  deps: ReaderDependencies,
): Promise<{
  readonly lines: readonly string[];
  readonly rawLines: readonly string[];
  readonly timings: readonly QueryTiming[];
}> => {
  const replies = new Map<string, { readonly letter: string; readonly rawReply: string }>();
  const timings: QueryTiming[] = [];
  const lines: string[] = [];
  const rawLines: string[] = [];
  for (const prompt of bundle.prompts) {
    if (!replies.has(prompt.query)) {
      const answered = await answerQuery(model, bundle, prompt.query, deps.now);
      replies.set(prompt.query, { letter: answered.letter, rawReply: answered.raw });
      if (!answered.letter || answered.letter === UNPARSEABLE_ROUTE) {
        deps.log(
          `unparseable reply for ${JSON.stringify(prompt.query.slice(0, 200))}: ${JSON.stringify(answered.raw.slice(0, 500))}`,
        );
      }
      timings.push(answered.timing);
    }
    const reply = replies.get(prompt.query) as {
      readonly letter: string;
      readonly rawReply: string;
    };
    lines.push(
      JSON.stringify({
        [bundle.names ? 'skill_name' : 'answer']: reply.letter || NO_ANSWER,
        query_id: prompt.query_id,
        run: prompt.run,
      }),
    );
    rawLines.push(
      JSON.stringify({ query_id: prompt.query_id, raw_reply: reply.rawReply, run: prompt.run }),
    );
  }
  return { lines, rawLines, timings };
};

const planFromManifest = (content: string): RepoPlan => {
  const plan = JSON.parse(content) as Partial<RepoPlan>;
  if (typeof plan.sha !== 'string' || !Array.isArray(plan.files)) {
    throw new Error('Invalid plan manifest.');
  }
  return plan as RepoPlan;
};

const planOf = async (
  deps: ReaderDependencies,
  id: string,
  wanted: (entryPath: string) => boolean,
): Promise<RepoPlan> => {
  const tree = await getJson<readonly TreeEntry[]>(
    deps.fetch,
    `${HUB}/api/models/${id}/tree/${MODEL_REVISION}?recursive=true`,
  );
  return {
    files: tree
      .filter(({ path: entryPath, type }) => type === 'file' && wanted(entryPath))
      .map(fileOf),
    id,
    sha: MODEL_REVISION,
  };
};

const preflightDependencies = (deps: ReaderDependencies): PreflightDeps => ({
  countTokens: () =>
    loadTokenCounter({
      cacheRoot: cacheRootOf(deps.env, deps.home),
      importLibrary: deps.importTokenizers,
      readText: (file) => deps.readText(file).catch(() => undefined),
      revision: MODEL_REVISION,
    }),
  readText: (file) => deps.readText(file).catch(() => undefined),
});

const rejectBy = (rejections: readonly Rejection[], deps: ReaderDependencies): ReaderError => {
  const lines = rejections.map(({ check, reason }) => `REJECTED by ${check}: ${reason}`);
  for (const line of lines) {
    deps.log(line);
  }
  return new ReaderError(lines.join('\n'), EXIT_CODES.rejected);
};

const repoDirOf = (cacheRoot: string, id: string): string =>
  path.join(cacheRoot, `models--${id.replace('/', '--')}`);

// The first run records the revision and file list; later runs reuse them with no network call,
// so a cached run works offline and every run reads the same pinned files.
const loadPlan = async (
  deps: ReaderDependencies,
  cacheRoot: string,
  id: string,
  wanted: (entryPath: string) => boolean,
): Promise<RepoPlan> => {
  const manifestPath = path.join(repoDirOf(cacheRoot, id), PLAN_FILE);
  if (await deps.exists(manifestPath)) {
    try {
      return planFromManifest(await deps.readText(manifestPath));
    } catch {
      deps.log(`ignoring an unreadable ${PLAN_FILE}; fetching a fresh plan`);
    }
  }
  const plan = await planOf(deps, id, wanted);
  await deps.mkdir(path.dirname(manifestPath));
  await deps.writeText(manifestPath, JSON.stringify(plan));
  return plan;
};

const secondsOf = (milliseconds: number): string => `${(milliseconds / 1000).toFixed(3)} s`;

const suggestFailure = async (
  model: ModelHandle,
  bundle: ReaderBundle,
  failure: ReaderFailure,
): Promise<string> => {
  if (!bundle.names) {
    const reply = await completeText(
      model,
      suggestionMessages(bundle.document, failure),
      SUGGEST_MAX_NEW_TOKENS,
    );
    const validation = validateDocumentSuggestion(reply, bundle.document, failure);
    return validation.status === 'accepted'
      ? validation.suggestion
      : `Rejected objective-reader diagnosis: ${validation.reason}. Inspect the saved question, raw reply, expected label, and source; do not edit from this diagnosis.`;
  }
  const routeReply = await completeText(
    model,
    routerSelectionMessages(bundle.document, failure.query),
    ROUTER_SELECTION_MAX_NEW_TOKENS,
  );
  const independentRoute = parseSkillName(routeReply, bundle.names);
  return completeText(
    model,
    routerDiagnosisMessages(bundle.document, failure, independentRoute),
    SUGGEST_MAX_NEW_TOKENS,
  );
};

export const usage = (): string =>
  'Usage: bun <agents-root>/scripts/evals/reader/index.ts [--host <absolute-socket-path>] '
  + '[--raw-replies <absolute-raw-replies-jsonl-path>] '
  + '[--preflight-document <relative-document> [--preflight-set <absolute-set-json-path>] '
  + '[--preflight-ratchet <absolute-ratchet-json-path>]] '
  + '<absolute-bundle-json-path> <absolute-answers-jsonl-path>; '
  + 'bun <agents-root>/scripts/evals/reader/index.ts suggest <bundle> <failures> <suggestions>; '
  + 'bun <agents-root>/scripts/evals/reader/index.ts batch <absolute-batch-json-path>; '
  + 'a failed run exits 1 and names its reason in the envelope data: failure, no-adapter, '
  + 'integrity, missing-dependency, too-long, or rejected (a preflight check rejected the candidate).';

const verifyBlob = async (
  deps: ReaderDependencies,
  file: FetchedFile,
  candidate: string,
): Promise<boolean> => {
  const local = await deps.openLocalFile(candidate);
  if (local?.size !== file.size) {
    return false;
  }
  if (file.sha256 !== undefined) {
    return (await deps.hashFile(candidate, 'sha256')) === file.sha256;
  }
  return (await deps.hashFile(candidate, 'git-sha1')) === file.oid;
};

const ensureBlob = async (
  deps: ReaderDependencies,
  file: FetchedFile,
  blobPath: string,
  url: string,
): Promise<void> => {
  if (await deps.exists(blobPath)) {
    if (await verifyBlob(deps, file, blobPath)) {
      return;
    }
    throw new ReaderError(
      `Cached blob for ${file.path} failed its integrity check.`,
      EXIT_CODES.integrity,
    );
  }
  await downloadBlob(deps, url, blobPath);
  if (!(await verifyBlob(deps, file, `${blobPath}.incomplete`))) {
    throw new ReaderError(
      `Downloaded ${file.path} failed its integrity check.`,
      EXIT_CODES.integrity,
    );
  }
  await deps.rename(`${blobPath}.incomplete`, blobPath);
};

const syncRepo = async (
  deps: ReaderDependencies,
  cacheRoot: string,
  plan: RepoPlan,
): Promise<{ readonly blobs: readonly string[]; readonly snapshotDir: string }> => {
  const repoDir = repoDirOf(cacheRoot, plan.id);
  const snapshotDir = path.join(repoDir, 'snapshots', plan.sha);
  await deps.mkdir(path.join(repoDir, 'blobs'));
  await deps.mkdir(path.join(repoDir, 'refs'));
  await deps.mkdir(snapshotDir);
  await deps.writeText(path.join(repoDir, 'refs', 'main'), plan.sha);
  const urlBase = `${HUB}/${plan.id}/resolve/${plan.sha}`;
  const blobs: string[] = [];
  for (const file of plan.files) {
    const blobName = file.sha256 ?? file.oid;
    await ensureBlob(deps, file, path.join(repoDir, 'blobs', blobName), `${urlBase}/${file.path}`);
    await linkIntoSnapshot(deps, snapshotDir, blobName, file);
    blobs.push(`${file.path}:${blobName}`);
  }
  return { blobs, snapshotDir };
};

export const ensureCache = async (
  deps: ReaderDependencies,
): Promise<{ readonly provenance: Provenance; readonly snapshotDir: string }> => {
  const cacheRoot = cacheRootOf(deps.env, deps.home);
  const plan = await loadPlan(deps, cacheRoot, MODEL_ID, (entryPath) => !entryPath.startsWith('.'));
  const model = await syncRepo(deps, cacheRoot, plan);
  return {
    provenance: {
      blobs: model.blobs,
      bundleSha256: VENDORED_BUNDLE_SHA256,
      modelRevision: plan.sha,
    },
    snapshotDir: model.snapshotDir,
  };
};

export const loadForPool = async (
  deps: ReaderDependencies,
  bundle: ReaderBundle,
  capacity: number,
): Promise<{
  readonly capacity: number;
  readonly model: ModelHandle;
  readonly provenance: Provenance;
}> => {
  const cache = await ensureCache(deps);
  await installGpu(deps);
  const loaded = await loadModel(deps, cache.snapshotDir, bundle, capacity);
  return { capacity: loaded.capacity, model: loaded.model, provenance: cache.provenance };
};

const batchHooks = (deps: ReaderDependencies): BatchHooks => {
  let sizing: Promise<InstanceSizing> | undefined;
  const sizingOf = (): Promise<InstanceSizing> => {
    sizing ??= ensureCache(deps).then((cache) => instanceSizing(deps, cache.snapshotDir));
    return sizing;
  };
  return {
    answerAll: (model, bundle) => answerAll(model, bundle, deps),
    capacityFor: kvCapacityFor,
    fail: (message) => new ReaderError(message, EXIT_CODES.failure),
    memoryFor: async (capacity) => planFor(deps, await sizingOf(), capacity),
    parseBundle,
    preflight: (spec, bundle) => preflight(spec, bundle.document, preflightDependencies(deps)),
    retain: (bundle, capacity) => retainReader(deps, loadForPool, bundle, capacity),
    suggest: suggestFailure,
    usage,
    withSession: (bundle, session, capacity) =>
      withReaderSession(deps, loadForPool, bundle, session, capacity),
  };
};

const runSuggest = async (args: readonly string[], deps: ReaderDependencies): Promise<number> => {
  const [bundlePath, failuresPath, suggestionsPath] = args;
  if (args.length !== 3 || !args.every((argument) => path.isAbsolute(argument))) {
    throw new ReaderError(usage(), EXIT_CODES.failure);
  }
  const bundle = parseBundle(await deps.readText(bundlePath), bundlePath);
  const failures = parseFailures(await deps.readText(failuresPath), failuresPath);
  return withReaderSession(
    deps,
    loadForPool,
    bundle,
    async (model, context, provenance, timing) => {
      const { startedLoad, loadedAt } = timing;
      const generationStarted = deps.now();
      const lines: string[] = [];
      for (const failure of failures) {
        const suggestion = await suggestFailure(model, bundle, failure);
        lines.push(JSON.stringify({ id: failure.id, suggestion }));
      }
      await deps.writeText(suggestionsPath, lines.map((line) => `${line}\n`).join(''));
      const endedAt = deps.now();
      deps.log(
        `GPU ready; context ${context.needed}/${context.capacity} tokens; generated ${lines.length} suggestions; `
          + `load ${secondsOf(loadedAt - startedLoad)}, generation ${secondsOf(endedAt - generationStarted)}, `
          + `total ${secondsOf(endedAt - startedLoad)}; model revision ${provenance.modelRevision}; `
          + `runtime bundle ${provenance.bundleSha256}`,
      );
      return EXIT_CODES.answered;
    },
  );
};

export const run = async (
  args: readonly string[],
  deps: ReaderDependencies,
  report?: (outcomes: readonly BatchOutcome[]) => void,
): Promise<number> => {
  if (args[0] === 'batch') {
    const outcomes = await runBatch(args.slice(1), deps, batchHooks(deps));
    report?.(outcomes);
    return EXIT_CODES.answered;
  }
  if (args[0] === 'suggest') {
    return runSuggest(args.slice(1), deps);
  }
  const parsed = parseAnswerArguments(args);
  if (parsed === undefined) {
    throw new ReaderError(usage(), EXIT_CODES.failure);
  }
  const { answersPath, bundlePath, preflight: spec, rawRepliesPath } = parsed;
  const bundle = parseBundle(await deps.readText(bundlePath), bundlePath);
  // The preflight gate runs before either answering path, so a host-mode call cannot skip it.
  const rejections = spec
    ? await preflight(spec, bundle.document, preflightDependencies(deps))
    : [];
  if (rejections.length > 0) {
    throw rejectBy(rejections, deps);
  }
  if (parsed.host !== undefined) {
    return answerThroughHost(deps, parsed.host, bundle, answersPath, rawRepliesPath);
  }
  return withReaderSession(
    deps,
    loadForPool,
    bundle,
    async (model, context, provenance, timing) => {
      const { startedLoad, loadedAt } = timing;
      await model.warmup();
      const warmAt = deps.now();
      const { lines, rawLines, timings } = await answerAll(model, bundle, deps);
      const endedAt = deps.now();
      await deps.writeText(answersPath, lines.map((line) => `${line}\n`).join(''));
      if (rawRepliesPath !== undefined) {
        await deps.writeText(rawRepliesPath, rawLines.map((line) => `${line}\n`).join(''));
      }
      deps.log(
        `GPU ready; context ${context.needed}/${context.capacity} tokens; `
          + `answered ${lines.length} probes from ${timings.length} queries; `
          + `load ${secondsOf(loadedAt - startedLoad)}, warmup ${secondsOf(warmAt - loadedAt)}, `
          + `total ${secondsOf(endedAt - startedLoad)}; last query first token `
          + `${secondsOf(timings.at(-1)?.firstTokenMs ?? 0)}, total ${secondsOf(timings.at(-1)?.totalMs ?? 0)}; `
          + `model revision ${provenance.modelRevision}; runtime bundle ${provenance.bundleSha256}`,
      );
      return EXIT_CODES.answered;
    },
  );
};

const readerBody = (
  mode: string,
  summary: string,
  positionals: string,
  arity: readonly [number, number],
  toArgs: (input: ParsedInput) => readonly string[],
  dependencies: () => ReaderDependencies,
  options?: CommandBody<unknown>['options'],
): CommandBody<unknown> => ({
  arity,
  ...(options ? { options } : {}),
  positionals,
  renderText: (data) => JSON.stringify(data),
  run: async (input) => {
    try {
      let outcomes: readonly BatchOutcome[] | undefined;
      await run(toArgs(input), dependencies(), (reported) => {
        outcomes = reported;
      });
      return outcomes === undefined ? { mode } : { mode, outcomes };
    } catch (error) {
      if (error instanceof ReaderError) {
        throw new CliError(error.message, 1, {
          reason: READER_REASONS[error.exitCode] ?? 'failure',
        });
      }
      throw error;
    }
  },
  summary,
});

export const createCommand = (
  dependencies: () => ReaderDependencies,
): CommandDeclaration<unknown> => ({
  commands: {
    answer: readerBody(
      'answer',
      'Answer every probe of a bundle with the local reader (the default command).',
      '<absolute-bundle-json-path> <absolute-answers-jsonl-path>',
      [2, 2],
      (input) => [
        ...[
          'host',
          'raw-replies',
          'preflight-document',
          'preflight-set',
          'preflight-ratchet',
        ].flatMap((name) => {
          const value = input.values[name];
          return typeof value === 'string' ? [`--${name}`, value] : [];
        }),
        ...input.positionals,
      ],
      dependencies,
      {
        host: {
          description: 'Send the bundle to a model host at this absolute Unix socket path.',
          type: 'string',
          value: 'absolute-socket-path',
        },
        'preflight-document': {
          description: 'Run the preflight checks on the bundle document under this relative path.',
          type: 'string',
          value: 'relative-document-path',
        },
        'preflight-ratchet': {
          description: 'Token ratchet file the preflight reads (needs --preflight-document).',
          type: 'string',
          value: 'absolute-ratchet-json-path',
        },
        'preflight-set': {
          description: 'Comprehension set the preflight reads probe evidence from.',
          type: 'string',
          value: 'absolute-set-json-path',
        },
        'raw-replies': {
          description: 'Also write the raw replies to this absolute JSONL path.',
          type: 'string',
          value: 'absolute-raw-replies-jsonl-path',
        },
      },
    ),
    batch: readerBody(
      'batch',
      'Run a batch manifest of documents in one reader session.',
      '<absolute-batch-json-path>',
      [1, 1],
      (input) => ['batch', ...input.positionals],
      dependencies,
    ),
    suggest: readerBody(
      'suggest',
      'Diagnose failed reading questions and write suggestions.',
      '<absolute-bundle-json-path> <absolute-failures-json-path> <absolute-suggestions-jsonl-path>',
      [3, 3],
      (input) => ['suggest', ...input.positionals],
      dependencies,
    ),
  },
  defaultCommand: 'answer',
  script: 'scripts/evals/reader/index.ts',
  summary:
    'Run the pinned local objective reader on the GPU; progress lines go to stderr as [objective-reader] lines.',
});

export const command = createCommand(defaultDependencies);

void runMain(command, import.meta.main);
