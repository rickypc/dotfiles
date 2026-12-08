import path from 'node:path';
import type { CommandResult } from '../../../utils/contracts.js';
import type { CommandExecutor } from '../../../utils/process.js';
import { type Measurement, NO_MEASUREMENT } from '../../../utils/quality-engine/decide.js';
import { isRecord } from '../../../utils/quality-engine/shared.js';
import {
  blindDocumentBundleFor,
  editorMeasurementOf,
  measurementFromRecords,
  parseResponses,
  parseTriggerQuerySet,
  type TriggerQuerySet,
} from '../../../utils/quality-engine/train/index.js';
import type { BatchOutcome } from '../runtime/batch.js';
import { isNoAdapterFailure } from '../runtime/index.js';
import {
  answersOf,
  applyCounterfactual,
  type CounterfactualPlan,
  type CounterfactualResult,
  counterfactualBundle,
  evidencesOf,
  planCounterfactual,
  resultOf,
  scoreCounterfactual,
} from './counterfactual.js';
import {
  type Intent,
  type IntentResult,
  intentQuerySet,
  isIntent,
  MAX_INTENTS,
  scoreIntents,
} from './intent.js';
import { RATCHET_FILE } from './tokens.js';

export interface BatchCandidateResult {
  readonly counterfactual?: CounterfactualResult;
  readonly failures: readonly BatchFailure[];
  readonly id: string;
  readonly intents: readonly IntentResult[];
  readonly measurement: Measurement;
  readonly passed: Readonly<Record<string, boolean>>;
  // Set when the reader's preflight rejected the candidate; nothing else in the result is measured.
  readonly rejected?: readonly { readonly check: string; readonly reason: string }[];
  readonly sourceSha256: string;
}

export interface BatchDeps {
  readonly agentsRoot: string;
  readonly executor: CommandExecutor;
  readonly makeTempDir: () => Promise<string>;
  readonly now?: () => Date;
  readonly readText: (file: string) => Promise<string | undefined>;
  readonly sha256: (text: string) => string;
  readonly toolsRoot: string;
  readonly writeText: (file: string, content: string) => Promise<void>;
}

export interface BatchFailure {
  readonly expected: string;
  readonly given: string;
  readonly id: string;
  readonly query: string;
  readonly rawReply?: string;
  readonly suggestion?: string;
}

export interface BatchHooks<Fingerprint> {
  readonly fingerprint: () => Fingerprint;
  readonly measurementOf: (stdout: string) => Measurement;
  readonly targetOf: (document: string) => { readonly setPath: string; readonly skill?: string };
}

// The librarian still imports the old name; it moves onto the core in a later plan (E-4).
export type BatchMeasurement = Measurement;

export interface BatchRequest {
  readonly targets: readonly BatchTarget[];
}

export interface BatchResult<Fingerprint> {
  readonly fingerprint: Fingerprint;
  readonly reader: string;
  readonly schemaVersion: 1;
  readonly targets: readonly {
    readonly candidates: readonly BatchCandidateResult[];
    readonly document: string;
    readonly setSha256: string;
  }[];
}

export interface BatchTarget {
  readonly candidates: readonly {
    readonly id: string;
    readonly intents?: readonly Intent[];
    readonly source?: string;
  }[];
  readonly document: string;
}

interface LoadedTarget {
  readonly counterfactual?: { readonly beforeAnswers: string; readonly plan: CounterfactualPlan };
  readonly current: string;
  readonly evidences: readonly string[];
  readonly querySet: TriggerQuerySet;
  readonly setPath: string;
  readonly setSha256: string;
}

interface MadeCandidate {
  readonly entry: Prepared;
  readonly items: readonly object[];
}

interface Prepared {
  readonly answersPath: string;
  readonly candidateId: string;
  readonly counterfactual?: {
    readonly afterAnswers: string;
    readonly beforeAnswers: string;
    readonly missing: readonly string[];
    readonly plan: CounterfactualPlan;
  };
  readonly document: string;
  readonly intent?: {
    readonly afterAnswers: string;
    readonly beforeAnswers: string;
    readonly intents: readonly Intent[];
  };
  readonly querySet: TriggerQuerySet;
  readonly rawRepliesPath: string;
  readonly setSha256: string;
  readonly sourceSha256: string;
  readonly suggestionsPath: string;
}

export const MAX_BATCH_CANDIDATES = 3;

const SEED_MODULUS = 4294967296;

const areIntents = (value: unknown): boolean =>
  value === undefined
  || (Array.isArray(value)
    && value.length <= MAX_INTENTS
    && value.every(isIntent)
    && new Set(value.map((intent: Intent) => intent.id)).size === value.length);

const counterfactualItem = async (
  base: string,
  source: string,
  loaded: LoadedTarget,
  deps: BatchDeps,
): Promise<
  | {
      readonly entry: Omit<NonNullable<Prepared['counterfactual']>, 'plan'>;
      readonly items: readonly object[];
      readonly plan: CounterfactualPlan;
    }
  | undefined
> => {
  if (loaded.counterfactual === undefined) {
    return undefined;
  }
  const { beforeAnswers, plan } = loaded.counterfactual;
  const applied = applyCounterfactual(plan, source);
  const afterAnswers = `${base}.cf-after.answers.jsonl`;
  await deps.writeText(`${base}.cf-after.bundle.json`, counterfactualBundle(plan, applied.text));
  return {
    entry: { afterAnswers, beforeAnswers, missing: applied.missing },
    items: [{ answersPath: afterAnswers, bundlePath: `${base}.cf-after.bundle.json` }],
    plan,
  };
};

const counterfactualResultOf = async (
  entry: Prepared,
  deps: BatchDeps,
): Promise<CounterfactualResult | undefined> => {
  if (entry.counterfactual === undefined) {
    return undefined;
  }
  const { afterAnswers, beforeAnswers, missing, plan } = entry.counterfactual;
  const before = await deps.readText(beforeAnswers);
  const after = await deps.readText(afterAnswers);
  if (before === undefined || after === undefined) {
    throw new Error(
      `The reader wrote no counterfactual answers for ${entry.document} (${entry.candidateId}).`,
    );
  }
  const score = scoreCounterfactual({
    after: answersOf(after),
    before: answersOf(before),
    missing,
    plan,
  });
  return resultOf(plan, score, missing);
};

const expectedOf = (querySet: TriggerQuerySet): Record<string, string> =>
  Object.fromEntries(
    querySet.queries
      .filter(
        (query) =>
          query.split === 'train' && query.retired === undefined && query.expected !== undefined,
      )
      .map((query) => [query.id, query.expected as string]),
  );

const intentItems = async (
  base: string,
  intents: readonly Intent[],
  texts: { readonly after: string; readonly before: string },
  deps: BatchDeps,
): Promise<{
  readonly afterAnswers: string;
  readonly beforeAnswers: string;
  readonly items: object[];
}> => {
  const querySet = intentQuerySet(intents);
  const sides = [
    ['before', texts.before],
    ['after', texts.after],
  ] as const;
  const items: object[] = [];
  for (const [side, text] of sides) {
    await deps.writeText(
      `${base}.intent-${side}.bundle.json`,
      JSON.stringify(blindDocumentBundleFor(querySet, text)),
    );
    items.push({
      answersPath: `${base}.intent-${side}.answers.jsonl`,
      bundlePath: `${base}.intent-${side}.bundle.json`,
    });
  }
  return {
    afterAnswers: `${base}.intent-after.answers.jsonl`,
    beforeAnswers: `${base}.intent-before.answers.jsonl`,
    items,
  };
};

const intentResultsOf = async (
  entry: Prepared,
  deps: BatchDeps,
): Promise<readonly IntentResult[]> => {
  if (entry.intent === undefined) {
    return [];
  }
  const before = await deps.readText(entry.intent.beforeAnswers);
  const after = await deps.readText(entry.intent.afterAnswers);
  if (before === undefined || after === undefined) {
    throw new Error(
      `The reader wrote no intent answers for ${entry.document} (${entry.candidateId}).`,
    );
  }
  return scoreIntents(entry.intent.intents, { after, before });
};

const isCandidate = (value: unknown): value is BatchTarget['candidates'][number] =>
  isRecord(value)
  && typeof value.id === 'string'
  && value.id.trim().length > 0
  && (value.source === undefined || typeof value.source === 'string')
  && areIntents(value.intents);

const isTarget = (value: unknown): value is BatchTarget =>
  isRecord(value)
  && typeof value.document === 'string'
  && !path.isAbsolute(value.document)
  && !value.document.split('/').includes('..')
  && Array.isArray(value.candidates)
  && value.candidates.length >= 1
  && value.candidates.length <= MAX_BATCH_CANDIDATES
  && value.candidates.every(isCandidate)
  && new Set(value.candidates.map((candidate: { id: string }) => candidate.id)).size
    === value.candidates.length;

const jsonLines = (text: string | undefined): readonly Record<string, string>[] =>
  (text ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, string>);

const loadTarget = async (
  document: string,
  deps: BatchDeps,
  hooks: BatchHooks<unknown>,
): Promise<LoadedTarget> => {
  const gate = hooks.targetOf(document);
  if (gate.skill !== undefined) {
    throw new Error(`evaluate-batch scores comprehension documents, not routing: ${document}`);
  }
  const setText = await deps.readText(path.join(deps.agentsRoot, gate.setPath));
  const current = await deps.readText(path.join(deps.agentsRoot, document));
  if (setText === undefined || current === undefined) {
    throw new Error(`Missing document or comprehension set for ${document}.`);
  }
  const querySet = parseTriggerQuerySet(setText, gate.setPath);
  if (querySet.kind !== 'comprehension') {
    throw new Error(`${gate.setPath} is not a comprehension set.`);
  }
  return {
    current,
    evidences: evidencesOf(setText),
    querySet,
    setPath: path.join(deps.agentsRoot, gate.setPath),
    setSha256: deps.sha256(setText),
  };
};

const mapOf = (
  rows: readonly Record<string, string>[],
  key: string,
  value: (row: Record<string, string>) => string | undefined,
): Map<string, string> => new Map(rows.map((row) => [row[key] ?? '', value(row) ?? '']));

const failuresFor = async (
  entry: Prepared,
  measurement: Measurement,
  deps: BatchDeps,
): Promise<readonly BatchFailure[]> => {
  const answers = jsonLines(await deps.readText(entry.answersPath));
  const given = mapOf(answers, 'query_id', (row) => row.answer ?? row.skill_name);
  const raw = mapOf(
    jsonLines(await deps.readText(entry.rawRepliesPath)),
    'query_id',
    (row) => row.raw_reply,
  );
  const suggestions = mapOf(
    jsonLines(await deps.readText(entry.suggestionsPath)),
    'id',
    (row) => row.suggestion,
  );
  return measurement.trainFailed.map((id) => {
    const probe = entry.querySet.queries.find((query) => query.id === id);
    return {
      expected: probe?.expected ?? '',
      given: given.get(id) ?? '',
      id,
      query: probe?.query ?? '',
      rawReply: raw.get(id),
      suggestion: suggestions.get(id),
    };
  });
};

const outcomesOf = (stdout: string): readonly (BatchOutcome | undefined)[] => {
  try {
    const envelope = JSON.parse(stdout) as { data?: { outcomes?: readonly BatchOutcome[] } };
    return envelope.data?.outcomes ?? [];
  } catch {
    return [];
  }
};

export const parseBatchRequest = (content: string): BatchRequest => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('The evaluate-batch request is not valid JSON.');
  }
  const targets = isRecord(parsed) ? parsed.targets : undefined;
  if (
    !isRecord(parsed)
    || parsed.schemaVersion !== 1
    || !Array.isArray(targets)
    || targets.length === 0
    || !targets.every(isTarget)
    || new Set(targets.map((target: BatchTarget) => target.document)).size !== targets.length
  ) {
    throw new Error(
      `The evaluate-batch request needs schemaVersion 1 and unique relative documents, each with 1 to ${MAX_BATCH_CANDIDATES} uniquely named candidates.`,
    );
  }
  return { targets } as BatchRequest;
};

const prepareCandidate = async (
  base: string,
  document: string,
  candidate: BatchTarget['candidates'][number],
  loaded: LoadedTarget,
  deps: BatchDeps,
): Promise<MadeCandidate> => {
  const source = candidate.source ?? loaded.current;
  const intents = candidate.intents ?? [];
  const planned =
    intents.length > 0
      ? await intentItems(base, intents, { after: source, before: loaded.current }, deps)
      : undefined;
  const counterfactual = await counterfactualItem(base, source, loaded, deps);
  const entry: Prepared = {
    answersPath: `${base}.answers.jsonl`,
    candidateId: candidate.id,
    counterfactual: counterfactual && { ...counterfactual.entry, plan: counterfactual.plan },
    document,
    intent: planned && {
      afterAnswers: planned.afterAnswers,
      beforeAnswers: planned.beforeAnswers,
      intents,
    },
    querySet: loaded.querySet,
    rawRepliesPath: `${base}.raw.jsonl`,
    setSha256: loaded.setSha256,
    sourceSha256: deps.sha256(source),
    suggestionsPath: `${base}.suggestions.jsonl`,
  };
  await deps.writeText(
    `${base}.bundle.json`,
    JSON.stringify(blindDocumentBundleFor(loaded.querySet, source)),
  );
  // The candidate's own bundle is preflighted by the reader; the derived intent and counterfactual
  // bundles ride in its group, so a rejected candidate costs no GPU time at all.
  const item = {
    answersPath: entry.answersPath,
    bundlePath: `${base}.bundle.json`,
    expected: expectedOf(loaded.querySet),
    group: base,
    preflight: {
      document,
      ratchetPath: path.join(deps.agentsRoot, RATCHET_FILE),
      setPath: loaded.setPath,
    },
    rawRepliesPath: entry.rawRepliesPath,
    suggestionsPath: entry.suggestionsPath,
  };
  const derived = [...(planned?.items ?? []), ...(counterfactual?.items ?? [])];
  return { entry, items: [item, ...derived.map((extra) => ({ ...extra, group: base }))] };
};

const prepareTarget = async (
  target: BatchTarget,
  offset: number,
  work: string,
  deps: BatchDeps,
  hooks: BatchHooks<unknown>,
): Promise<readonly MadeCandidate[]> => {
  const loaded = await loadTarget(target.document, deps, hooks);
  const beforeBase = path.join(work, `${offset}.cf-before`);
  const seed = (deps.now?.() ?? new Date()).getTime() % SEED_MODULUS;
  const plan = planCounterfactual(loaded.current, loaded.evidences, seed);
  const withPlan: LoadedTarget =
    plan.probes.length === 0
      ? loaded
      : { ...loaded, counterfactual: { beforeAnswers: `${beforeBase}.answers.jsonl`, plan } };
  const made: MadeCandidate[] = [];
  for (const candidate of target.candidates) {
    const base = path.join(work, `${offset + made.length}`);
    made.push(await prepareCandidate(base, target.document, candidate, withPlan, deps));
  }
  if (withPlan.counterfactual === undefined || made[0] === undefined) {
    return made;
  }
  await deps.writeText(`${beforeBase}.bundle.json`, counterfactualBundle(plan, plan.mutatedText));
  const beforeItem = {
    answersPath: withPlan.counterfactual.beforeAnswers,
    bundlePath: `${beforeBase}.bundle.json`,
  };
  made[0] = { ...made[0], items: [...made[0].items, beforeItem] };
  return made;
};

const rejectedResult = (
  entry: Prepared,
  rejected: NonNullable<BatchCandidateResult['rejected']>,
): BatchCandidateResult => ({
  failures: [],
  id: entry.candidateId,
  intents: [],
  measurement: NO_MEASUREMENT,
  passed: {},
  rejected,
  sourceSha256: entry.sourceSha256,
});

/** The one reader spawn: runs the runtime batch over a manifest and fails in the reader's own words. */
export const runReaderBatch = async (
  deps: Pick<BatchDeps, 'executor' | 'toolsRoot'>,
  manifestPath: string,
  options: { readonly during?: string; readonly timeoutMs: number },
): Promise<CommandResult> => {
  const read = await deps.executor({
    args: [
      path.join(deps.toolsRoot, 'scripts', 'loom', 'runtime', 'index.ts'),
      'batch',
      manifestPath,
    ],
    command: 'bun',
    timeoutMs: options.timeoutMs,
  });
  if (read.code !== 0) {
    const hint = isNoAdapterFailure(read.stdout)
      ? ' (no GPU adapter: run this command outside the sandbox)'
      : '';
    const details = read.stderr.trim() || read.stdout.trim();
    throw new Error(
      `objective reader exited ${read.code}${hint}${options.during ?? ''}: ${details.slice(-300)}`,
    );
  }
  return read;
};

const scoreOf = async (
  entry: Prepared,
  deps: BatchDeps,
  hooks: BatchHooks<unknown>,
): Promise<BatchCandidateResult> => {
  const answers = await deps.readText(entry.answersPath);
  if (answers === undefined) {
    throw new Error(`The reader wrote no answers for ${entry.document} (${entry.candidateId}).`);
  }
  const scored = measurementFromRecords(entry.querySet, parseResponses(answers, entry.answersPath));
  const measurement = hooks.measurementOf(
    JSON.stringify({ measurement: editorMeasurementOf(scored) }),
  );
  const counterfactual = await counterfactualResultOf(entry, deps);
  return {
    ...(counterfactual === undefined ? {} : { counterfactual }),
    failures: await failuresFor(entry, measurement, deps),
    id: entry.candidateId,
    intents: await intentResultsOf(entry, deps),
    measurement,
    passed: Object.fromEntries(scored.perQuery.map((query) => [query.id, query.passed])),
    sourceSha256: entry.sourceSha256,
  };
};

export const evaluateBatch = async <Fingerprint>(
  requestText: string,
  deps: BatchDeps,
  hooks: BatchHooks<Fingerprint>,
): Promise<BatchResult<Fingerprint>> => {
  const request = parseBatchRequest(requestText);
  const work = await deps.makeTempDir();
  const made: MadeCandidate[] = [];
  for (const target of request.targets) {
    made.push(...(await prepareTarget(target, made.length, work, deps, hooks)));
  }
  const manifestPath = path.join(work, 'batch.json');
  await deps.writeText(manifestPath, JSON.stringify({ items: made.flatMap(({ items }) => items) }));
  const read = await runReaderBatch(deps, manifestPath, { timeoutMs: 40 * 60 * 1000 });
  const outcomes = outcomesOf(read.stdout);
  const starts = made.map((_, index) =>
    made.slice(0, index).reduce((total, { items }) => total + items.length, 0),
  );
  const results = await Promise.all(
    made.map(({ entry }, index) => {
      const outcome = outcomes[starts[index] as number];
      return outcome?.status === 'rejected'
        ? rejectedResult(entry, outcome.rejections)
        : scoreOf(entry, deps, hooks);
    }),
  );
  return {
    fingerprint: hooks.fingerprint(),
    reader: read.stderr.trim(),
    schemaVersion: 1,
    targets: request.targets.map((target) => ({
      candidates: results.filter((_, index) => made[index]?.entry.document === target.document),
      document: target.document,
      setSha256:
        made.find(({ entry }) => entry.document === target.document)?.entry.setSha256 ?? '',
    })),
  };
};
