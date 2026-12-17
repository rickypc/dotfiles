/**
 * scripts/evals/reader/provider.ts - the Gemma reader as a promptfoo provider.
 *
 * Promptfoo loads this module through a file URL and instantiates its default export with `new`,
 * calling `callApi` once per test case. The module stays free of static imports from the
 * repository - promptfoo's TypeScript loader resolves a provider module against its own runtime, so
 * a relative repo import would not survive the load. Its runtime therefore arrives through the
 * provider config the engine compiles into the promptfoo configuration: the absolute path of the
 * host-connector module and the host socket path, both passed as strings and loaded with a dynamic
 * import the loader cannot rewrite.
 *
 * The budget is the provider's own: the compiled config carries the instance count the probe
 * measured with the 25 percent buffer, the provider builds one limiter per instance, and a caller
 * never hands it a concurrency number. Each callApi answers exactly one probe, so promptfoo's own
 * test concurrency and this limiter together give the engine its wave behavior.
 */

import { pathToFileURL } from 'node:url';
import { availableMemory } from './available-memory.js';
import { ADMISSION_FRACTION, capacityForCharacters } from './capacity.js';

import { type ConcurrencyLimiter, createLimiter } from './limiter.js';

interface AnswerFrame {
  readonly error?: unknown;
  readonly lines?: unknown;
  readonly rawLines?: unknown;
}

interface HostClient {
  readonly close: () => Promise<void>;
  readonly request: (request: unknown) => Promise<unknown>;
}

interface HostConnectorModule {
  readonly connectHost: (hostPath: string) => Promise<unknown>;
}

/** What one call returns; `error` carries a host refusal so a run never reads it as an empty answer. */
interface ProviderAnswer {
  readonly error?: string;
  readonly output: string;
}
interface ProviderConfig {
  readonly hostPath?: unknown;
  readonly instances?: unknown;
  readonly kvPerToken?: unknown;
  readonly runtimeEntry?: unknown;
  readonly weightsBytes?: unknown;
}

interface ProviderObject {
  readonly callApi: (prompt: string, context: ReaderContext) => Promise<ProviderAnswer>;
  readonly id: () => string;
}

interface ReaderContext {
  readonly vars: ReaderVars;
}

/** What one compiled case carries as its prompt variables. */
interface ReaderVars {
  readonly answersPath?: unknown;
  readonly bundle?: unknown;
  readonly hostPath?: unknown;
  readonly instances?: unknown;
  readonly probe?: unknown;
  readonly rawRepliesPath?: unknown;
  readonly runtimeEntry?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** The one limiter per provider instance, created from the compiled config's instance count. */
const limiters = new Map<string, ConcurrencyLimiter>();

/** Loads the host-connector module the engine named, so the provider holds no repo import. */
const connectHostFor = async (
  runtimeEntry: string,
  hostPath: string,
): Promise<HostClient | undefined> => {
  const loaded = (await import(pathToFileURL(runtimeEntry).href)) as Partial<HostConnectorModule>;
  if (typeof loaded.connectHost !== 'function') {
    return undefined;
  }
  return (await loaded.connectHost(hostPath)) as HostClient;
};

const limiterFor = (instances: number): ConcurrencyLimiter => {
  const key = String(instances);
  const existing = limiters.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = createLimiter({
    fraction: ADMISSION_FRACTION,
    freeBytes: () => availableMemory(),
    limit: instances,
    onShortfall: (message) => process.stderr.write(`[provider] ${message}\n`),
  });
  limiters.set(key, created);
  return created;
};

const linesOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((line): line is string => typeof line === 'string') : [];

/** One answer inside one slot: connect, request, and always close the host client. */
const answerInsideSlot = async (
  runtimeEntry: string,
  hostPath: string,
  request: ReaderVars,
): Promise<ProviderAnswer> => {
  const client = await connectHostFor(runtimeEntry, hostPath);
  if (client === undefined) {
    return { output: '' };
  }
  try {
    const frame = (await client.request({
      answersPath: textOf(request.answersPath) ?? '',
      bundle: request.bundle,
      rawRepliesPath: textOf(request.rawRepliesPath),
    })) as AnswerFrame;
    if (isRecord(frame.error)) {
      return {
        error: String(frame.error.message ?? 'The reader host refused the request.'),
        output: '',
      };
    }
    return { output: linesOf(frame.lines).join('\n') };
  } finally {
    await client.close();
  }
};

/** The request one case sends, read from the compiled prompt and the provider config. */
const requestFor = (
  config: ProviderConfig,
  vars: ReaderVars,
): { hostPath: string; instances: number; runtimeEntry: string } | undefined => {
  const runtimeEntry = textOf(config.runtimeEntry) ?? textOf(vars.runtimeEntry);
  const hostPath = textOf(config.hostPath) ?? textOf(vars.hostPath);
  if (runtimeEntry === undefined || hostPath === undefined) {
    return undefined;
  }
  const instances = Number(config.instances ?? vars.instances ?? 1);
  return {
    hostPath,
    instances: Number.isSafeInteger(instances) && instances > 0 ? instances : 1,
    runtimeEntry,
  };
};

const wholeNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
/** The bytes one answer holds: the weights plus the KV cache its own document needs. */
const costOf = (config: ProviderConfig, bundle: unknown): number => {
  const weights = wholeNumber(config.weightsBytes);
  const perToken = wholeNumber(config.kvPerToken);
  if (weights === 0 || perToken === 0 || !isRecord(bundle)) {
    return 0;
  }
  const prompts = Array.isArray(bundle.prompts) ? bundle.prompts : [];
  const longest = prompts.reduce<number>(
    (most, prompt) => Math.max(most, String(isRecord(prompt) ? prompt.query : '').length),
    0,
  );
  const characters =
    String(bundle.instructions ?? '').length + String(bundle.document ?? '').length + longest;
  return weights + capacityForCharacters(characters) * perToken;
};
const providerObject = (config: ProviderConfig): ProviderObject => ({
  callApi: async (_prompt, context) => {
    const vars = isRecord(context?.vars) ? context.vars : {};
    const request = requestFor(config, vars);
    if (request === undefined) {
      return { output: '' };
    }
    return limiterFor(request.instances).run(
      () => answerInsideSlot(request.runtimeEntry, request.hostPath, vars),
      costOf(config, vars.bundle),
    );
  },
  id: () => 'agents-gemma-reader',
});

/** Promptfoo instantiates the default export and reads its provider config off its own entry. */
export default function GemmaReaderProvider(config: ProviderConfig = {}): ProviderObject {
  const options = isRecord(config) ? config : {};
  // Promptfoo hands the constructor its provider entry, so the settings sit under `config`.
  return providerObject(isRecord(options.config) ? options.config : options);
}
