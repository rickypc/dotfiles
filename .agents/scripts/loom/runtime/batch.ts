import path from 'node:path';

import type { ModelHandle, ReaderBundle, ReaderDependencies, ReaderFailure } from './index.js';
import { gib, type MemoryPlan } from './memory.js';
import type { PreflightSpec, Rejection } from './preflight.js';

export interface BatchHooks {
  readonly answerAll: (
    model: ModelHandle,
    bundle: ReaderBundle,
    deps: ReaderDependencies,
  ) => Promise<{ readonly lines: readonly string[]; readonly rawLines: readonly string[] }>;
  readonly capacityFor: (bundle: ReaderBundle) => number;
  readonly fail: (message: string) => Error;
  readonly memoryFor: (capacity: number) => Promise<MemoryPlan>;
  readonly parseBundle: (content: string, sourcePath: string) => ReaderBundle;
  readonly preflight: (spec: PreflightSpec, bundle: ReaderBundle) => Promise<readonly Rejection[]>;
  readonly retain: (bundle: ReaderBundle, capacity: number) => Promise<() => Promise<void>>;
  readonly suggest: (
    model: ModelHandle,
    bundle: ReaderBundle,
    failure: ReaderFailure,
  ) => Promise<string>;
  readonly usage: () => string;
  readonly withSession: <Value>(
    bundle: ReaderBundle,
    run: (model: ModelHandle) => Promise<Value>,
    capacity: number,
  ) => Promise<Value>;
}

export interface BatchItem {
  readonly answersPath: string;
  readonly bundlePath: string;
  readonly expected?: Readonly<Record<string, string>>;
  // Items sharing a group stand or fall together: one rejected item skips the rest of its group.
  readonly group?: string;
  readonly preflight?: PreflightSpec;
  readonly rawRepliesPath?: string;
  readonly suggestionsPath?: string;
}

// One outcome per manifest item, in manifest order, whatever batch or check settled it.
export type BatchOutcome =
  | { readonly bundlePath: string; readonly probes: number; readonly status: 'answered' }
  | {
      readonly bundlePath: string;
      readonly rejections: readonly Rejection[];
      readonly status: 'rejected';
    }
  | { readonly bundlePath: string; readonly reason: string; readonly status: 'skipped' };

interface Loaded {
  readonly bundle: ReaderBundle;
  readonly item: BatchItem;
}

type Outcomes = (BatchOutcome | undefined)[];

interface Run {
  readonly deps: ReaderDependencies;
  readonly hooks: BatchHooks;
  readonly loaded: readonly Loaded[];
  readonly outcomes: Outcomes;
}

interface Sized {
  readonly capacity: number;
  readonly index: number;
}

// Sorted by capacity, a chunk grows until the next item would push one instance past the memory
// target; that item opens the next chunk, so small documents share a cheap instance and a large
// one gets its own. Every chunk is one instance sized to its largest document.
const chunksOf = (
  sized: readonly Sized[],
  withinTarget: (capacity: number) => boolean,
): Sized[][] =>
  [...sized]
    .sort((a, b) => a.capacity - b.capacity || a.index - b.index)
    .reduce<Sized[][]>((chunks, entry) => {
      const current = chunks.at(-1);
      if (current === undefined || !withinTarget(entry.capacity)) {
        chunks.push([entry]);
      } else {
        current.push(entry);
      }
      return chunks;
    }, []);

const failuresOf = (
  bundle: ReaderBundle,
  lines: readonly string[],
  rawLines: readonly string[],
  expected: Readonly<Record<string, string>>,
): readonly ReaderFailure[] => {
  const given = new Map<string, string>();
  for (const line of lines) {
    const entry = JSON.parse(line) as { answer?: string; query_id: string; skill_name?: string };
    given.set(entry.query_id, entry.answer ?? entry.skill_name ?? '');
  }
  const raw = new Map<string, string>(
    rawLines.map((line) => {
      const entry = JSON.parse(line) as { query_id: string; raw_reply: string };
      return [entry.query_id, entry.raw_reply];
    }),
  );
  return Object.entries(expected)
    .filter(([id, letter]) => given.has(id) && given.get(id) !== letter)
    .map(([id, letter]) => ({
      expected: letter,
      given: given.get(id) ?? '',
      id,
      query: bundle.prompts.find((prompt) => prompt.query_id === id)?.query ?? '',
      rawReply: raw.get(id),
    }));
};

const answerItem = async (
  model: ModelHandle,
  { bundle, item }: Loaded,
  deps: ReaderDependencies,
  hooks: BatchHooks,
): Promise<number> => {
  const { lines, rawLines } = await hooks.answerAll(model, bundle, deps);
  const joined = (values: readonly string[]): string => values.map((line) => `${line}\n`).join('');
  await deps.writeText(item.answersPath, joined(lines));
  if (item.rawRepliesPath !== undefined) {
    await deps.writeText(item.rawRepliesPath, joined(rawLines));
  }
  if (item.suggestionsPath !== undefined) {
    const suggestions: string[] = [];
    for (const failure of failuresOf(bundle, lines, rawLines, item.expected ?? {})) {
      const suggestion = await hooks.suggest(model, bundle, failure);
      suggestions.push(JSON.stringify({ id: failure.id, suggestion }));
    }
    await deps.writeText(item.suggestionsPath, joined(suggestions));
  }
  return lines.length;
};

// One instance serves the whole batch, sized to the largest document, so a batch never holds two
// resident models. The runtime keeps only the prefix a new prompt shares with the previous one,
// and each document is warmed up before its probes.
const answerDocument = (
  entry: Loaded,
  capacity: number,
  deps: ReaderDependencies,
  hooks: BatchHooks,
): Promise<number> =>
  hooks.withSession(
    entry.bundle,
    async (model) => {
      await model.warmup();
      const probes = await answerItem(model, entry, deps, hooks);
      deps.log(`GPU ready; answered ${probes} probes for ${entry.item.bundlePath}`);
      return probes;
    },
    capacity,
  );

const isBatchItem = (value: unknown): value is BatchItem => {
  const item = value as Partial<Record<keyof BatchItem, unknown>> | null;
  const optional = [item?.rawRepliesPath, item?.suggestionsPath];
  const spec = item?.preflight as Partial<Record<keyof PreflightSpec, unknown>> | undefined;
  return (
    typeof item === 'object'
    && item !== null
    && (item.group === undefined || typeof item.group === 'string')
    && (spec === undefined || (typeof spec === 'object' && typeof spec?.document === 'string'))
    && [item.answersPath, item.bundlePath].every(
      (entry) => typeof entry === 'string' && path.isAbsolute(entry),
    )
    && optional.every(
      (entry) => entry === undefined || (typeof entry === 'string' && path.isAbsolute(entry)),
    )
    && (item.expected === undefined
      || (typeof item.expected === 'object' && item.expected !== null))
  );
};

export const parseBatchManifest = (
  content: string,
  sourcePath: string,
  fail: (message: string) => Error,
): readonly BatchItem[] => {
  let parsed: { items?: unknown };
  try {
    parsed = JSON.parse(content) as { items?: unknown };
  } catch {
    throw fail(`${sourcePath} is not valid JSON.`);
  }
  const items = parsed.items;
  if (!Array.isArray(items) || items.length === 0 || !items.every(isBatchItem)) {
    throw fail(
      `${sourcePath} must hold a non-empty items array of objects with absolute bundlePath and answersPath.`,
    );
  }
  return items;
};

const reject = (run: Run, index: number, rejections: readonly Rejection[]): void => {
  const bundlePath = (run.loaded[index] as Loaded).item.bundlePath;
  run.outcomes[index] = { bundlePath, rejections, status: 'rejected' };
  for (const { check, reason } of rejections) {
    run.deps.log(`REJECTED by ${check}: ${reason} [${bundlePath}]`);
  }
};

const preflightAll = async (run: Run): Promise<void> => {
  for (const [index, { bundle, item }] of run.loaded.entries()) {
    const rejections = item.preflight ? await run.hooks.preflight(item.preflight, bundle) : [];
    if (rejections.length > 0) {
      reject(run, index, rejections);
    }
  }
};

const runChunk = async (run: Run, chunk: readonly Sized[]): Promise<void> => {
  const last = chunk.at(-1) as Sized;
  const release = await run.hooks.retain((run.loaded[last.index] as Loaded).bundle, last.capacity);
  try {
    for (const { index } of [...chunk].sort((a, b) => a.index - b.index)) {
      const entry = run.loaded[index] as Loaded;
      const probes = await answerDocument(entry, last.capacity, run.deps, run.hooks);
      run.outcomes[index] = { bundlePath: entry.item.bundlePath, probes, status: 'answered' };
    }
  } finally {
    await release();
  }
};

// Every remaining item becomes a Sized entry unless one instance for it alone would pass the
// memory ceiling, which rejects that item in its own slot and leaves the others untouched.
const sizeAll = async (run: Run): Promise<{ plans: Map<number, MemoryPlan>; sized: Sized[] }> => {
  const plans = new Map<number, MemoryPlan>();
  const sized: Sized[] = [];
  for (const [index, { bundle }] of run.loaded.entries()) {
    const capacity = run.hooks.capacityFor(bundle);
    const plan = plans.get(capacity) ?? (await run.hooks.memoryFor(capacity));
    plans.set(capacity, plan);
    if (run.outcomes[index] !== undefined) {
      continue;
    }
    if (plan.withinCeiling) {
      sized.push({ capacity, index });
    } else {
      const reason = `Needs ${capacity} tokens of context; one instance would use ${gib(plan.estimate)} GiB, over the ${gib(plan.ceiling)} GiB ceiling.`;
      reject(run, index, [{ check: 'memory', reason }]);
    }
  }
  return { plans, sized };
};

// A rejected candidate drops its whole group, so its derived bundles cost no GPU time either.
const skipSiblings = (run: Run): void => {
  const dropped = new Set(
    run.loaded.flatMap(({ item }, index) =>
      run.outcomes[index] && item.group ? [item.group] : [],
    ),
  );
  for (const [index, { item }] of run.loaded.entries()) {
    const group = item.group;
    if (run.outcomes[index] === undefined && group !== undefined && dropped.has(group)) {
      run.outcomes[index] = {
        bundlePath: item.bundlePath,
        reason: `${group} was rejected by preflight`,
        status: 'skipped',
      };
    }
  }
};

export const runBatch = async (
  args: readonly string[],
  deps: ReaderDependencies,
  hooks: BatchHooks,
): Promise<readonly BatchOutcome[]> => {
  const [manifestPath] = args;
  if (args.length !== 1 || !path.isAbsolute(manifestPath as string)) {
    throw hooks.fail(hooks.usage());
  }
  const items = parseBatchManifest(
    await deps.readText(manifestPath as string),
    manifestPath as string,
    hooks.fail,
  );
  const loaded = await Promise.all(
    items.map(async (item) => ({
      bundle: hooks.parseBundle(await deps.readText(item.bundlePath), item.bundlePath),
      item,
    })),
  );
  const run: Run = { deps, hooks, loaded, outcomes: new Array(items.length).fill(undefined) };
  await preflightAll(run);
  skipSiblings(run);
  const { plans, sized } = await sizeAll(run);
  for (const chunk of chunksOf(sized, (capacity) => plans.get(capacity)?.withinTarget === true)) {
    await runChunk(run, chunk);
  }
  return run.outcomes as BatchOutcome[];
};
