import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS_ROOT_FLAG, agentsRootOf, splitAgentsRoot } from '../../../utils/agents-root.js';
import type { CommandDeclaration } from '../../../utils/cli/declaration.js';
import { errorMessage } from '../../../utils/cli/errors.js';
import type { CommandExecutor } from '../../../utils/process.js';
import { bunExecutor } from '../../../utils/process.js';
import { keptSkillDirectoryNames } from '../../../utils/scan-ignore.js';
import {
  cacheRootOf,
  DOCUMENT_READER_VERSION,
  isNoAdapterFailure,
  MAX_NEW_TOKENS,
  MODEL_REVISION,
  READER_VERSION,
  ROUTER_MAX_NEW_TOKENS,
  ROUTER_VERSION,
  VENDORED_BUNDLE_SHA256,
} from '../runtime/index.js';
import { evaluateBatch } from './batch.js';
import { calibrateOwners } from './calibrate.js';
import { buildCommand } from './command.js';
import { recordGuardOnly } from './guard-only.js';
import {
  CATALOG_ROUTING_RECEIPT,
  DESCRIPTION_PREFIX,
  type GateTarget,
  instructionDocuments,
  isGlobalAgentsRoot,
  RECEIPT_DIRECTORY,
  ROOT_DOCUMENT_PATTERN,
  ROUTING_RECEIPT,
  ROUTING_TOKEN,
  receiptPathFor,
  routingReceiptPathFor,
  routingSkillTarget,
  setPathFor,
} from './paths.js';
import { policyContext, policyProblems } from './policy.js';
import { assertNotRejected, orRejected, preflightFlags } from './preflight.js';
import { recordCounterfactual } from './record-check.js';
import type { RoutingRuntime } from './routing.js';
import {
  recordRouting as recordRoutingImpl,
  verifyRouting as verifyRoutingImpl,
} from './routing.js';
import {
  loadTokenCounter,
  mergeChecks,
  packageCheck,
  type TokenCounterResult,
  tokenChecks,
} from './tokens.js';

export type { GateTarget };
export {
  CATALOG_ROUTING_RECEIPT,
  DESCRIPTION_PREFIX,
  instructionDocuments,
  isGlobalAgentsRoot,
  RECEIPT_DIRECTORY,
  ROOT_DOCUMENT_PATTERN,
  ROUTING_RECEIPT,
  ROUTING_TOKEN,
  receiptPathFor,
  routingReceiptPathFor,
  routingSkillTarget,
  setPathFor,
};

export interface Baseline {
  readonly trainPassed: readonly string[];
  readonly validationPassed: number;
}

interface DecideOptions extends RecordOptions {
  // Routing compares score totals: the router reads every description, so one edit moves other
  // skills' probes; a per-probe rule would reject edits for noise the editor cannot control.
  readonly aggregate?: boolean;
  // Train probes a rule change can flip; present only where the document has calibrated atoms.
  readonly core?: readonly string[];
  readonly fingerprintChanged: boolean;
}

export type Decision =
  | 'allowed-equal'
  | 'baseline'
  | 'guard-only'
  | 'improved'
  | 'perfect'
  | 'rebaseline'
  | 'swap';

export interface DirectoryItem {
  readonly isDirectory: boolean;
  readonly name: string;
}

export interface Fingerprint {
  readonly bundleSha256: string;
  readonly maxNewTokens: number;
  readonly modelRevision: string;
  readonly readerVersion: string;
}

export interface GateDependencies {
  // The content root: documents, skills, comprehension sets, and receipts live under it.
  readonly agentsRoot: string;
  readonly executor: CommandExecutor;
  readonly listDirectory: (directory: string) => Promise<readonly DirectoryItem[]>;
  readonly makeTempDir: () => Promise<string>;
  readonly now: () => Date;
  readonly readText: (file: string) => Promise<string | undefined>;
  readonly sha256: (text: string) => string;
  // Counts Gemma tokens; a harness without a tokenizer leaves it out, which skips the token gate.
  readonly tokenCounter?: () => Promise<TokenCounterResult>;
  // The package root: executable helpers (`scripts/<name>`) always resolve from it.
  readonly toolsRoot: string;
  readonly write: (message: string) => void;
  readonly writeText: (file: string, content: string) => Promise<void>;
}

interface Inputs {
  readonly documentText: string;
  readonly setText: string;
}

type JsonFormatter = (value: unknown, indent: number, lead: number) => string;

interface Measured {
  readonly answers: string;
  readonly bundle: string;
  readonly measurement: Measurement;
  readonly rawReplies: string;
  readonly readerLog: string;
  readonly work: string;
}

export interface Measurement {
  readonly trainFailed: readonly string[];
  readonly trainPassed: readonly string[];
  readonly validationPassed: number;
  readonly validationTotal: number;
}

interface ProbeDetail {
  readonly evidence?: string;
  readonly expected?: string;
  readonly id: string;
  readonly query?: string;
  readonly should_trigger?: boolean;
}

interface ProbeSet {
  readonly queries?: readonly {
    readonly id: string;
    readonly retired?: unknown;
    readonly split?: string;
  }[];
}

export interface Receipt {
  readonly baseline: Baseline | null;
  readonly catalogManifestSha256?: string;
  readonly counterfactual?: { readonly probes: number; readonly seed: number };
  readonly decision: Decision;
  readonly document: string;
  readonly documentSha256: string;
  readonly fingerprint: Fingerprint;
  readonly measurement: Measurement;
  readonly reason: string;
  readonly runId?: string;
  readonly runReferenceSha256?: string;
  readonly schema: 1;
  readonly selfSha256: string;
  readonly setPath: string;
  readonly setSha256: string;
}

export interface RecordOptions {
  readonly allowEqualReason?: string;
  readonly guardOnly?: boolean;
  readonly rebaselineReason?: string;
  readonly swapReason?: string;
}

export type Verdict =
  | { readonly accepted: true; readonly decision: Decision; readonly problems: readonly string[] }
  | { readonly accepted: false; readonly decision?: never; readonly problems: readonly string[] };

export const ROUTING_BATCH = 4;

const PACKAGE_ROOT = agentsRootOf(path.dirname(fileURLToPath(import.meta.url)));

const activeTrainIds = (set: ProbeSet): readonly string[] =>
  (set.queries ?? [])
    .filter((query) => query.split === 'train' && query.retired === undefined)
    .map((query) => query.id);

const baselineOf = (previous: Receipt | undefined): Baseline | null =>
  previous === undefined
    ? null
    : {
        trainPassed: previous.measurement.trainPassed,
        validationPassed: previous.measurement.validationPassed,
      };

export const currentFingerprint = (routing = false): Fingerprint => ({
  bundleSha256: VENDORED_BUNDLE_SHA256,
  maxNewTokens: routing ? ROUTER_MAX_NEW_TOKENS : MAX_NEW_TOKENS,
  modelRevision: MODEL_REVISION,
  readerVersion: routing ? `${READER_VERSION}+${ROUTER_VERSION}` : DOCUMENT_READER_VERSION,
});

export const defaultDependencies = (agentsRoot = PACKAGE_ROOT): GateDependencies => ({
  agentsRoot,
  executor: bunExecutor,
  listDirectory: async (directory) =>
    (await readdir(directory, { withFileTypes: true })).map((entry) => ({
      isDirectory: entry.isDirectory(),
      name: entry.name,
    })),
  makeTempDir: () => mkdtemp(path.join(tmpdir(), 'instruction-gate-')),
  now: () => new Date(),
  readText: async (file) => {
    try {
      return await readFile(file, 'utf8');
    } catch {
      return undefined;
    }
  },
  sha256: (text) => createHash('sha256').update(text).digest('hex'),
  tokenCounter: () =>
    loadTokenCounter({
      cacheRoot: cacheRootOf(process.env, homedir()),
      importLibrary: () => import('@huggingface/tokenizers'),
      readText: async (file) => {
        try {
          return await readFile(file, 'utf8');
        } catch {
          return undefined;
        }
      },
      revision: MODEL_REVISION,
    }),
  toolsRoot: PACKAGE_ROOT,
  write: (message) => process.stdout.write(message),
  writeText: async (file, content) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content, 'utf8');
  },
});

export const fingerprintMatches = (left: Fingerprint, right: Fingerprint): boolean =>
  left.bundleSha256 === right.bundleSha256
  && left.maxNewTokens === right.maxNewTokens
  && left.modelRevision === right.modelRevision
  && left.readerVersion === right.readerVersion;

const gainedScore = (
  candidate: Measurement,
  baseline: Baseline,
  aggregate: boolean | undefined,
): boolean =>
  (aggregate
    ? candidate.trainPassed.length > baseline.trainPassed.length
    : candidate.trainPassed.some((id) => !baseline.trainPassed.includes(id)))
  || candidate.validationPassed > baseline.validationPassed;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

// Keys are sorted at every depth so the stored file satisfies the repository's sorted-keys lint and
// the seal does not depend on object construction order.
const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  return isRecord(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, canonicalize(value[key])]),
      )
    : value;
};

const measurementOf = (stdout: string): Measurement => {
  const parsed: unknown = JSON.parse(stdout);
  const measurement = isRecord(parsed) ? parsed.measurement : undefined;
  const train = isRecord(measurement) ? measurement.trainQueries : undefined;
  const validation = isRecord(measurement) ? measurement.validation : undefined;
  if (!Array.isArray(train) || !isRecord(validation)) {
    throw new Error('train measure returned no trainQueries or validation.');
  }
  const entries = train as readonly { readonly id: string; readonly passed: boolean }[];
  return {
    trainFailed: entries.filter((entry) => !entry.passed).map((entry) => entry.id),
    trainPassed: entries.filter((entry) => entry.passed).map((entry) => entry.id),
    validationPassed: Number(validation.passedQueries),
    validationTotal: Number(validation.totalQueries),
  };
};

const optionValue = (args: readonly string[], flag: string): string | undefined => {
  const index = args.indexOf(flag);
  const value = index === -1 ? undefined : args[index + 1];
  return value?.startsWith('--') ? undefined : value;
};

const parseReceipt = (content: string): Receipt | undefined => {
  try {
    const value: unknown = JSON.parse(content);
    return isRecord(value) && value.schema === 1 ? (value as unknown as Receipt) : undefined;
  } catch {
    return undefined;
  }
};

const readerFailureDetails = (stdout: string, stderr: string): string => {
  const text = stdout.trim();
  const details = text.startsWith('{') ? text : stderr.trim() || text;
  return details.slice(0, 500) || '(no output captured)';
};

const measureDocument = async (target: GateTarget, deps: GateDependencies): Promise<Measured> => {
  const work = await deps.makeTempDir();
  const set = target.skill
    ? path.join(deps.agentsRoot, 'skills', target.skill)
    : path.join(deps.agentsRoot, target.setPath);
  const script = (name: string): string => path.join(deps.toolsRoot, 'scripts', name);
  const bundle = path.join(work, 'bundle.json');
  const answers = path.join(work, 'answers.jsonl');
  const rawReplies = path.join(work, 'raw-replies.jsonl');
  const built = await deps.executor({
    args: [script('loom/index.ts'), '--format', 'text', 'skill-train', 'bundle', set],
    command: 'bun',
  });
  if (built.code !== 0) {
    throw new Error(`train bundle failed: ${built.stderr.trim()}`);
  }
  await deps.writeText(bundle, built.stdout);
  const read = await deps.executor({
    args: [
      script('loom/runtime/index.ts'),
      '--raw-replies',
      rawReplies,
      ...preflightFlags(target, deps.agentsRoot),
      bundle,
      answers,
    ],
    command: 'bun',
    timeoutMs: 20 * 60 * 1000,
  });
  assertNotRejected(read.code, read.stderr);
  if (read.code !== 0) {
    const hint = isNoAdapterFailure(read.stdout)
      ? ' (no GPU adapter: run this command outside the sandbox)'
      : '';
    const details = readerFailureDetails(read.stdout, read.stderr);
    throw new Error(`objective reader exited ${read.code}${hint}: ${details}`);
  }
  const measured = await deps.executor({
    args: [
      script('loom/index.ts'),
      '--format',
      'text',
      'skill-train',
      'measure',
      set,
      answers,
      '--measure-only',
      '--ledger-root',
      path.join(work, 'ledger'),
    ],
    command: 'bun',
  });
  if (measured.code !== 0) {
    throw new Error(`train measure failed: ${measured.stderr.trim()}`);
  }
  return {
    answers,
    bundle,
    measurement: measurementOf(measured.stdout),
    rawReplies,
    readerLog: read.stderr,
    work,
  };
};

const reasonProblems = (receipt: Receipt): string[] =>
  ['allowed-equal', 'rebaseline', 'swap'].includes(receipt.decision) && receipt.reason.trim() === ''
    ? [`The ${receipt.decision} decision has no recorded reason.`]
    : [];

// The never-worse rule: nothing that passed at baseline may fail now, held-out validation may not
// lose a pass, and a target that still has failing train probes must gain at least one pass.
const rebaselineVerdict = (options: DecideOptions): Verdict =>
  options.rebaselineReason
    ? { accepted: true, decision: 'rebaseline', problems: [] }
    : {
        accepted: false,
        problems: [
          'The reader changed since the baseline, so scores are not comparable; rerun with --rebaseline <reason>.',
        ],
      };

const sameIds = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && [...left].sort().join('\n') === [...right].sort().join('\n');

const worseProblems = (
  candidate: Measurement,
  baseline: Baseline,
  aggregate: boolean | undefined,
): string[] => {
  const problems = aggregate
    ? candidate.trainPassed.length < baseline.trainPassed.length
      ? [
          `Train score fell from ${baseline.trainPassed.length} to ${candidate.trainPassed.length} passing probes.`,
        ]
      : []
    : baseline.trainPassed
        .filter((id) => candidate.trainFailed.includes(id))
        .map((id) => `Train probe ${id} passed at baseline and now fails.`);
  if (candidate.validationTotal > 0 && candidate.validationPassed < baseline.validationPassed) {
    problems.push(
      `Held-out validation fell from ${baseline.validationPassed} to ${candidate.validationPassed} passing probes.`,
    );
  }
  return problems;
};

export const decide = (
  candidate: Measurement,
  baseline: Baseline | null,
  options: DecideOptions,
): Verdict => {
  if (baseline === null) {
    return { accepted: true, decision: 'baseline', problems: [] };
  }
  if (options.fingerprintChanged) {
    return rebaselineVerdict(options);
  }
  const policy =
    options.core === undefined
      ? undefined
      : policyProblems(candidate, baseline, options.core, options.swapReason);
  const problems = policy?.problems ?? worseProblems(candidate, baseline, options.aggregate);
  if (problems.length > 0) {
    return { accepted: false, problems };
  }
  if (policy?.swapped) {
    return { accepted: true, decision: 'swap', problems: [] };
  }
  if (gainedScore(candidate, baseline, options.aggregate)) {
    return { accepted: true, decision: 'improved', problems: [] };
  }
  if (candidate.trainFailed.length === 0) {
    return { accepted: true, decision: 'perfect', problems: [] };
  }
  return options.allowEqualReason
    ? { accepted: true, decision: 'allowed-equal', problems: [] }
    : {
        accepted: false,
        problems: [
          'The edit did not improve a target that still has failing probes; rewrite until a probe newly passes, or rerun with --allow-equal <reason>.',
        ],
      };
};

const comparisonProblems = (receipt: Receipt, aggregate: boolean): string[] => {
  if (!receipt.baseline || /^(baseline|guard-only|rebaseline|swap)$/u.test(receipt.decision)) {
    return [];
  }
  const verdict = decide(receipt.measurement, receipt.baseline, {
    aggregate,
    allowEqualReason: receipt.decision === 'allowed-equal' ? receipt.reason : undefined,
    fingerprintChanged: false,
  });
  return verdict.problems.map((problem) => `Recorded result is worse: ${problem}`);
};

const JSON_LINE_WIDTH = 100;

export const activationSkills = async (deps: GateDependencies): Promise<readonly string[]> => {
  const skills = await deps.listDirectory(path.join(deps.agentsRoot, 'skills'));
  const named = await Promise.all(
    keptSkillDirectoryNames(skills.filter((item) => item.isDirectory)).map(async (name) => {
      const entries = await deps.listDirectory(path.join(deps.agentsRoot, 'skills', name));
      return entries.some((entry) => entry.name === 'SKILL.md') ? [name] : [];
    }),
  );
  return named.flat().sort();
};

// The router reads every description, so one catalog hash stales the routing receipt.
export const catalogSha = async (
  deps: GateDependencies,
  skills: readonly string[],
): Promise<string | undefined> => {
  const first = skills[0];
  if (first === undefined) {
    return undefined;
  }
  const built = await deps.executor({
    args: [
      path.join(deps.toolsRoot, 'scripts', 'loom', 'index.ts'),
      '--format',
      'text',
      'skill-train',
      'bundle',
      path.join(deps.agentsRoot, 'skills', first),
    ],
    command: 'bun',
  });
  try {
    return built.code === 0
      ? deps.sha256(JSON.stringify((JSON.parse(built.stdout) as { catalog: unknown }).catalog))
      : undefined;
  } catch {
    return undefined;
  }
};

const counterfactualField = (
  result: { readonly probes: number; readonly seed: number } | undefined,
): Pick<Receipt, 'counterfactual'> =>
  result === undefined ? {} : { counterfactual: { probes: result.probes, seed: result.seed } };

const formatArray = (
  value: readonly unknown[],
  indent: number,
  lead: number,
  formatChild: JsonFormatter,
): string => {
  if (value.length === 0) {
    return '[]';
  }
  const inline = JSON.stringify(value).replaceAll(',', ', ');
  if (value.every((item) => !isRecord(item)) && lead + inline.length + 1 <= JSON_LINE_WIDTH) {
    return inline;
  }
  const pad = ' '.repeat(indent);
  const items = value.map((item) => `${pad}  ${formatChild(item, indent + 2, indent + 2)}`);
  return `[\n${items.join(',\n')}\n${pad}]`;
};

const formatObject = (
  value: Record<string, unknown>,
  indent: number,
  formatChild: JsonFormatter,
): string => {
  const pad = ' '.repeat(indent);
  const entries = Object.entries(value).map(([key, child]) => {
    const head = `${pad}  ${JSON.stringify(key)}: `;
    return `${head}${formatChild(child, indent + 2, head.length)}`;
  });
  return entries.length === 0 ? '{}' : `{\n${entries.join(',\n')}\n${pad}}`;
};

function formatJsonValue(value: unknown, indent: number, lead: number): string {
  if (Array.isArray(value)) {
    return formatArray(value, indent, lead, formatJsonValue);
  }
  return isRecord(value) ? formatObject(value, indent, formatJsonValue) : JSON.stringify(value);
}

// Matches the repository's Biome JSON format: short arrays stay on one line.
export const formatReceipt = (receipt: Receipt): string => `${formatJsonValue(receipt, 0, 0)}\n`;

const isCustomRoot = (deps: GateDependencies): boolean => deps.agentsRoot !== deps.toolsRoot;

const missingInput = (
  target: GateTarget,
  documentText: string | undefined,
  setText: string | undefined,
): string | undefined =>
  documentText === undefined || setText === undefined
    ? `${target.document}: missing document or comprehension set ${target.setPath}`
    : undefined;

const queriesOf = (setText: string): readonly ProbeDetail[] =>
  (JSON.parse(setText) as { queries: readonly ProbeDetail[] }).queries;

const failureEntries = async (
  measured: Measured,
  setText: string,
  deps: GateDependencies,
): Promise<
  readonly { expected: string; given: string; id: string; query: string; rawReply?: string }[]
> => {
  const queries = queriesOf(setText);
  const answerLines = ((await deps.readText(measured.answers)) ?? '').split('\n').filter(Boolean);
  const rawReplyLines = ((await deps.readText(measured.rawReplies)) ?? '')
    .split('\n')
    .filter(Boolean);
  const rawReplies = new Map<string, string>();
  for (const line of rawReplyLines) {
    const entry = JSON.parse(line) as { query_id?: string; raw_reply?: string };
    if (entry.query_id !== undefined && entry.raw_reply !== undefined) {
      rawReplies.set(entry.query_id, entry.raw_reply);
    }
  }
  const given = new Map<string, string>();
  for (const line of answerLines) {
    const entry = JSON.parse(line) as {
      answer?: string;
      query_id?: string;
      skill_name?: string;
    };
    given.set(entry.query_id ?? '', entry.answer ?? entry.skill_name ?? '');
  }
  return measured.measurement.trainFailed.map((id) => {
    const probe = queries.find((query) => query.id === id);
    const reply = given.get(id);
    return {
      expected: probe?.expected ?? '',
      given: reply ?? '',
      id,
      query: probe?.query ?? '',
      rawReply: rawReplies.get(id),
    };
  });
};

// Everything the next rewrite needs, in one block: each failing probe with the objective reader's own view.
const diagnose = async (
  target: GateTarget,
  measured: Measured,
  setText: string,
  deps: GateDependencies,
  baselineRegression = false,
): Promise<string> => {
  const failures = await failureEntries(measured, setText, deps);
  if (failures.length === 0) {
    return '';
  }
  const failuresPath = path.join(measured.work, 'failures.json');
  const suggestionsPath = path.join(measured.work, 'suggestions.jsonl');
  await deps.writeText(failuresPath, JSON.stringify(failures));
  const suggested = await deps.executor({
    args: [
      path.join(deps.toolsRoot, 'scripts', 'loom', 'runtime', 'index.ts'),
      'suggest',
      measured.bundle,
      failuresPath,
      suggestionsPath,
    ],
    command: 'bun',
    timeoutMs: 20 * 60 * 1000,
  });
  const text = suggested.code === 0 ? await deps.readText(suggestionsPath) : undefined;
  const suggestions = new Map<string, string>(
    (text ?? '')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const entry = JSON.parse(line) as { id: string; suggestion: string };
        return [entry.id, entry.suggestion];
      }),
  );
  const queries = queriesOf(setText);
  const blocks = failures.map((failure) => {
    const evidence = queries.find((query) => query.id === failure.id)?.evidence ?? '';
    return [
      `--- ${failure.id}: expected ${failure.expected}, the reader answered ${failure.given}`,
      failure.query,
      `Source rule: ${evidence}`,
      `Reader's original reply: ${JSON.stringify(failure.rawReply ?? '(not captured)')}`,
      `Reader's view: ${suggestions.get(failure.id) ?? '(no suggestion available)'}`,
    ].join('\n');
  });
  const advice = baselineRegression
    ? 'A baseline-passing train probe regressed. The independent diagnosis is advisory; compare it '
      + 'with the original reply, source, and expected answer. For a placement issue, move the existing rule beside '
      + 'the output it governs without changing the rule. For a wording issue, state the intended order '
      + 'or condition so the expected answer follows. Choose the change needed to fix the behavior; '
      + 'there is no edit-size cap. Preserve unrelated accepted behavior, then record again.'
    : 'The independent diagnosis is advisory; compare it with the original reply, source, and expected answer. For a '
      + 'placement issue, move the existing rule beside the output it governs without changing the rule. '
      + 'For a wording issue, state the intended order or condition so the expected answer follows. '
      + 'Choose the change needed to fix the behavior; there is no edit-size cap. Then record again.';
  const odd = measured.readerLog
    .split('\n')
    .filter((line) => line.includes('unparseable reply'))
    .slice(0, 5);
  const replies =
    odd.length > 0
      ? `Replies the reader gave that were not a skill name or letter:\n${odd.join('\n')}\n`
      : '';
  return `DIAGNOSIS ${target.document}: failing train probes. ${advice}\n${blocks.join('\n')}\n${replies}`;
};

const recordRouting = (options: RecordOptions, deps: GateDependencies): Promise<boolean> =>
  recordRoutingImpl(options, deps, routingRuntime);

const sealedFields = (receipt: Omit<Receipt, 'selfSha256'>): string =>
  JSON.stringify(canonicalize(receipt));

export const sealReceipt = (
  receipt: Omit<Receipt, 'selfSha256'>,
  sha256: (text: string) => string,
): Receipt => canonicalize({ ...receipt, selfSha256: sha256(sealedFields(receipt)) }) as Receipt;

const staleProblems = (receipt: Receipt, inputs: Inputs, deps: GateDependencies): string[] => {
  const stale: string[] = [];
  if (receipt.documentSha256 !== deps.sha256(inputs.documentText)) {
    stale.push('The document changed after its receipt was recorded.');
  }
  if (receipt.setSha256 !== deps.sha256(inputs.setText)) {
    stale.push('The comprehension set changed after its receipt was recorded.');
  }
  return stale;
};

export const targetOf = (document: string, deps: GateDependencies): GateTarget => {
  const central = isGlobalAgentsRoot(deps.agentsRoot);
  return {
    document,
    receiptPath: receiptPathFor(document, central),
    setPath: setPathFor(document, central),
  };
};

export const usage = (): string =>
  'Usage: bun <agents-root>/scripts/loom/index.ts verify [--agents-root <absolute-path>]; '
  + 'bun <agents-root>/scripts/loom/index.ts record [--agents-root <absolute-path>] '
  + '[--allow-equal <reason>] [--rebaseline <reason>] [--allow-swap <reason>] '
  + '[--guard-only] '
  + '[<instruction-path> | descriptions]...; '
  + 'bun <agents-root>/scripts/loom/index.ts evaluate-batch <absolute-request-json> [<absolute-output-json>] '
  + '(score up to 3 candidate sources per document in one reader run; writes no receipt); '
  + 'bun <agents-root>/scripts/loom/index.ts package-check [<instruction-path>]... '
  + '(compare the changed instruction documents with HEAD: no net Gemma token growth and no lost atom); '
  + 'bun <agents-root>/scripts/loom/index.ts calibrate <owner-id>... [--write] '
  + '(mutate selected atoms, record which probes flip, and with --write store it in the atom maps) '
  + '--agents-root selects the content root (documents, skills, sets, receipts) for a '
  + 'project-local agents root; scripts still run from the gate package. '
  + 'The routing of skill descriptions is gated only for the default global root: '
  + 'with --agents-root, verify skips it and record rejects `descriptions`.';

export const parseRecordArguments = (
  args: readonly string[],
): { readonly documents: readonly string[]; readonly options: RecordOptions } => {
  const options: RecordOptions = {
    allowEqualReason: optionValue(args, '--allow-equal'),
    guardOnly: args.includes('--guard-only'),
    rebaselineReason: optionValue(args, '--rebaseline'),
    swapReason: optionValue(args, '--allow-swap'),
  };
  for (const flag of ['--allow-equal', '--rebaseline', '--allow-swap']) {
    if (args.includes(flag) && !optionValue(args, flag)?.trim()) {
      throw new Error(`${flag} needs a written reason. ${usage()}`);
    }
  }
  const values = new Set([options.allowEqualReason, options.rebaselineReason, options.swapReason]);
  const documents = args.filter((arg) => !arg.startsWith('--') && !values.has(arg));
  return { documents, options };
};

const withoutSeal = (receipt: Receipt): Omit<Receipt, 'selfSha256'> => {
  const { selfSha256: _seal, ...rest } = receipt;
  return rest;
};

const recordedProblems = (
  receipt: Receipt,
  deps: GateDependencies,
  expected: {
    readonly fingerprint: Fingerprint;
    readonly ids: readonly string[];
    readonly routing: boolean;
  },
): string[] => {
  const recordedIds = [...receipt.measurement.trainPassed, ...receipt.measurement.trainFailed];
  const checks: readonly [boolean, string][] = [
    [
      receipt.selfSha256 !== deps.sha256(sealedFields(withoutSeal(receipt))),
      'The receipt was edited by hand: its seal does not match.',
    ],
    [
      !fingerprintMatches(receipt.fingerprint, expected.fingerprint),
      'The receipt was recorded by a different reader; rerun record with --rebaseline <reason>.',
    ],
    [
      !sameIds(recordedIds, expected.ids),
      'The receipt does not cover exactly the active train probes of the set.',
    ],
  ];
  return [
    ...checks.filter(([failing]) => failing).map(([, message]) => message),
    ...comparisonProblems(receipt, expected.routing),
    ...reasonProblems(receipt),
  ];
};

const withProblems = (verdict: Verdict, problems: readonly string[]): Verdict =>
  problems.length === 0
    ? verdict
    : { accepted: false, problems: [...verdict.problems, ...problems] };

const recordTarget = async (
  target: GateTarget,
  options: RecordOptions,
  deps: GateDependencies,
): Promise<boolean> => {
  const [documentText, setText, previousText] = await Promise.all([
    deps.readText(path.join(deps.agentsRoot, target.document)),
    deps.readText(path.join(deps.agentsRoot, target.setPath)),
    deps.readText(path.join(deps.agentsRoot, target.receiptPath)),
  ]);
  const missing = missingInput(target, documentText, setText);
  if (missing !== undefined || documentText === undefined || setText === undefined) {
    deps.write(`${missing}\n`);
    return false;
  }
  const policy = await policyContext(deps, target, isGlobalAgentsRoot(deps.agentsRoot));
  if (policy.blocked !== undefined) {
    deps.write(`${policy.blocked}\n`);
    return false;
  }
  const previous = previousText === undefined ? undefined : parseReceipt(previousText);
  const measured = await orRejected(() => measureDocument(target, deps));
  if ('rejected' in measured) {
    deps.write(`${measured.rejected}\n`);
    return false;
  }
  const { measurement } = measured;
  const baseline = baselineOf(previous);
  const checked = await recordCounterfactual(
    { document: target.document, documentText, setText, work: measured.work },
    deps,
  );
  const decided = decide(measurement, baseline, {
    ...options,
    core: policy.core,
    fingerprintChanged:
      previous !== undefined && !fingerprintMatches(previous.fingerprint, currentFingerprint()),
  });
  const verdict = withProblems(decided, checked.problems);
  const baselineRegression = verdict.problems.some((problem) =>
    problem.includes('passed at baseline and now fails'),
  );
  const score = `train ${measurement.trainPassed.length}/${measurement.trainPassed.length + measurement.trainFailed.length}, validation ${measurement.validationPassed}/${measurement.validationTotal}`;
  if (!verdict.accepted || verdict.decision === undefined) {
    deps.write(
      `REJECTED ${target.document} (${score})\n${verdict.problems.map((p) => `  - ${p}`).join('\n')}\n`,
    );
    deps.write(await diagnose(target, measured, setText, deps, baselineRegression));
    return false;
  }
  const reason = options.rebaselineReason ?? options.allowEqualReason ?? options.swapReason ?? '';
  const receipt = sealReceipt(
    {
      baseline: baselineOf(previous),
      ...counterfactualField(checked.result),
      decision: verdict.decision,
      document: target.document,
      documentSha256: deps.sha256(documentText),
      fingerprint: currentFingerprint(),
      measurement,
      reason: ['allowed-equal', 'rebaseline', 'swap'].includes(verdict.decision) ? reason : '',
      schema: 1,
      setPath: target.setPath,
      setSha256: deps.sha256(setText),
    },
    deps.sha256,
  );
  await deps.writeText(path.join(deps.agentsRoot, target.receiptPath), formatReceipt(receipt));
  deps.write(`ACCEPTED ${target.document} (${score}) as ${verdict.decision}\n`);
  deps.write(await diagnose(target, measured, setText, deps));
  return true;
};

const recordSafely = async (
  token: string,
  options: RecordOptions,
  deps: GateDependencies,
): Promise<boolean> => {
  try {
    if (token === ROUTING_TOKEN) {
      return await recordRouting(options, deps);
    }
    const target = targetOf(token, deps);
    return await (options.guardOnly === true
      ? recordGuardOnly(target, deps, { ...routingRuntime, parse: parseReceipt })
      : recordTarget(target, options, deps));
  } catch (error) {
    deps.write(`FAILED ${token}: ${errorMessage(error)}\n`);
    return false;
  }
};

const routingRuntime: RoutingRuntime = {
  currentFingerprint,
  decide,
  fingerprintMatches,
  formatReceipt,
  measureDocument,
  recordedProblems,
  sealReceipt,
};

const calibrateCommand = async (
  args: readonly string[],
  deps: GateDependencies,
): Promise<number> => {
  const owners = args.filter((arg) => arg !== '--write');
  if (owners.length === 0 || args.length - owners.length > 1) {
    throw new Error(usage());
  }
  const report = await calibrateOwners(deps, owners, args.includes('--write'));
  deps.write(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
};

// One reader run over every candidate source in a batch request; writes no receipt.
export const evaluateBatchText = (requestText: string, deps: GateDependencies) =>
  evaluateBatch(requestText, deps, {
    fingerprint: currentFingerprint,
    measurementOf,
    targetOf: (document) => targetOf(document, deps),
  });

const evaluateBatchCommand = async (
  args: readonly string[],
  deps: GateDependencies,
): Promise<number> => {
  const [requestPath, outputPath, ...extra] = args;
  if (
    !requestPath
    || !path.isAbsolute(requestPath)
    || extra.length > 0
    || (outputPath && !path.isAbsolute(outputPath))
  ) {
    throw new Error(usage());
  }
  const requestText = await deps.readText(requestPath);
  if (requestText === undefined) {
    throw new Error(`Missing evaluate-batch request: ${requestPath}`);
  }
  const result = await evaluateBatchText(requestText, deps);
  const rendered = `${JSON.stringify(result, null, 2)}\n`;
  if (outputPath) {
    await deps.writeText(outputPath, rendered);
  }
  deps.write(rendered);
  return 0;
};

export const verifyRouting = (deps: GateDependencies): Promise<readonly string[]> =>
  verifyRoutingImpl(deps, routingRuntime);

export const verifyTarget = async (
  target: GateTarget,
  deps: GateDependencies,
): Promise<readonly string[]> => {
  const [documentText, setText, receiptText] = await Promise.all([
    deps.readText(path.join(deps.agentsRoot, target.document)),
    deps.readText(path.join(deps.agentsRoot, target.setPath)),
    deps.readText(path.join(deps.agentsRoot, target.receiptPath)),
  ]);
  if (documentText === undefined) {
    return ['The instruction document is missing.'];
  }
  if (setText === undefined) {
    return [
      `No comprehension set at ${target.setPath}; create it (one probe per rule) before editing.`,
    ];
  }
  const receipt = receiptText === undefined ? undefined : parseReceipt(receiptText);
  if (receipt === undefined) {
    return [`No valid receipt at ${target.receiptPath}; run record where a GPU adapter exists.`];
  }
  return [
    ...staleProblems(receipt, { documentText, setText }, deps),
    ...recordedProblems(receipt, deps, {
      fingerprint: currentFingerprint(),
      ids: activeTrainIds(JSON.parse(setText) as ProbeSet),
      routing: false,
    }),
  ];
};

const recordPlan = async (
  documents: readonly string[],
  deps: GateDependencies,
): Promise<readonly string[]> => {
  if (documents.length > 0) {
    return documents;
  }
  const stale: string[] = [];
  for (const document of await instructionDocuments(deps)) {
    if ((await verifyTarget(targetOf(document, deps), deps)).length > 0) {
      stale.push(document);
    }
  }
  return isCustomRoot(deps) || (await verifyRouting(deps)).length === 0
    ? stale
    : [...stale, ROUTING_TOKEN];
};

export const record = async (
  documents: readonly string[],
  options: RecordOptions,
  deps: GateDependencies,
): Promise<number> => {
  let failures = 0;
  for (const token of await recordPlan(documents, deps)) {
    failures += (await recordSafely(token, options, deps)) ? 0 : 1;
  }
  deps.write(
    failures === 0
      ? 'instruction-gate: record complete.\n'
      : `instruction-gate: ${failures} target(s) not accepted.\n`,
  );
  return failures === 0 ? 0 : 1;
};

export const verify = async (deps: GateDependencies): Promise<number> => {
  const documents = await instructionDocuments(deps);
  if (documents.length === 0) {
    deps.write(
      'instruction-gate: failed - no instruction documents found under the agents root.\n',
    );
    return 1;
  }
  const checks: (readonly [string, readonly string[]])[] = [];
  for (const document of documents) {
    checks.push([document, await verifyTarget(targetOf(document, deps), deps)]);
  }
  if (!isCustomRoot(deps)) {
    checks.push([ROUTING_TOKEN, await verifyRouting(deps)]);
  }
  const merged = mergeChecks(checks, await tokenChecks(documents, deps));
  const failing = merged.filter(([, problems]) => problems.length > 0);
  for (const [name, problems] of failing) {
    deps.write(`instruction-gate: ${name}\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
  }
  if (failing.length > 0) {
    deps.write(
      `instruction-gate: failed - ${failing.length} of ${merged.length} checks need a receipt. `
        + 'Run `bun scripts/loom/index.ts record` where a GPU adapter exists.\n',
    );
    return 1;
  }
  deps.write(
    `instruction-gate: passed - ${documents.length} instruction documents${isCustomRoot(deps) ? '' : ' and the skill description routing'} have current, never-worse receipts.\n`,
  );
  return 0;
};

export const run = async (args: readonly string[], base: GateDependencies): Promise<number> => {
  const [command, ...given] = args;
  const { rest, root } = await splitAgentsRoot(given, base.listDirectory);
  const deps = root === undefined ? base : { ...base, agentsRoot: root };
  if (command === 'verify' && rest.length === 0) {
    return verify(deps);
  }
  if (command === 'evaluate-batch') {
    return evaluateBatchCommand(rest, deps);
  }
  if (command === 'calibrate') {
    return calibrateCommand(rest, deps);
  }
  if (command === 'package-check') {
    return packageCheck(rest, { ...deps, listDocuments: () => instructionDocuments(deps) });
  }
  if (command === 'record') {
    const parsed = parseRecordArguments(rest);
    if (isCustomRoot(deps) && parsed.documents.includes(ROUTING_TOKEN)) {
      throw new Error(
        `${ROUTING_TOKEN} is gated only for the default root, not with ${AGENTS_ROOT_FLAG}.`,
      );
    }
    return record(parsed.documents, parsed.options, deps);
  }
  throw new Error(usage());
};

export const createCommand = (
  makeDeps: () => GateDependencies = defaultDependencies,
): CommandDeclaration<unknown> => buildCommand(run, makeDeps);

export const command = createCommand();
