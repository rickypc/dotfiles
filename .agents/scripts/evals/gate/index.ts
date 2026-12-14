import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS_ROOT_FLAG, agentsRootOf, splitAgentsRoot } from '../../../utils/agents-root.js';
import type { CommandDeclaration } from '../../../utils/cli/declaration.js';
import { errorMessage } from '../../../utils/cli/errors.js';
import type { CommandExecutor } from '../../../utils/process.js';
import { bunExecutor } from '../../../utils/process.js';
import { auditAtoms } from '../engine/atom/audit.js';
import { ownerIdOfSet, rebuildAtomMaps } from '../engine/atom/build.js';
import type { DecidePolicy } from '../engine/decide.js';
import { decide } from '../engine/decide.js';
import { sha256Hex } from '../engine/seal.js';
import type { Receipt, Target } from '../engine/target.js';
import {
  fingerprintMatches,
  judge,
  parseReceipt,
  receiptFor,
  receiptText,
  recordedProblems,
  sealReceipt,
  unreadableReceipt,
  withProblems,
} from '../engine/target.js';
import { cacheRootOf, MODEL_REVISION } from '../reader/index.js';
import { preflight } from '../reader/preflight.js';
import type { CatalogFinalizeRequest } from '../record-ledger.js';
import { evaluateBatch } from './batch.js';
import { calibrateOwners } from './calibrate.js';
import { buildCommand } from './command.js';
import { concurrencyOverrides } from './concurrency.js';
import { recordGuardOnly } from './guard-only.js';
import { type HostSpawner, hostSpawner } from './host-dispatch.js';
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
import { policyContext } from './policy.js';
import { orRejected } from './preflight.js';
import { freeMemoryOf, instanceEstimateBytesOf } from './probe.js';
import {
  catalogSha,
  currentFingerprint,
  type Measured,
  measureDocument,
  measurementOf,
} from './reader.js';
import { recordCounterfactual } from './record-check.js';
import { recordRouting, verifyRouting } from './routing.js';
import {
  loadTokenCounter,
  mergeChecks,
  packageCheck,
  type TokenCounterResult,
  tokenChecks,
} from './tokens.js';

export type {
  Baseline,
  Decision,
  Measurement,
  Verdict,
} from '../engine/decide.js';
export type { Fingerprint, Receipt } from '../engine/target.js';
export { activationSkills, verifyRouting } from './routing.js';
export type { GateTarget };
export {
  CATALOG_ROUTING_RECEIPT,
  catalogSha,
  currentFingerprint,
  DESCRIPTION_PREFIX,
  decide,
  fingerprintMatches,
  instructionDocuments,
  isGlobalAgentsRoot,
  RECEIPT_DIRECTORY,
  ROOT_DOCUMENT_PATTERN,
  ROUTING_RECEIPT,
  ROUTING_TOKEN,
  receiptPathFor,
  receiptText as formatReceipt,
  routingReceiptPathFor,
  routingSkillTarget,
  sealReceipt,
  setPathFor,
};

export interface DirectoryItem {
  readonly isDirectory: boolean;
  readonly name: string;
}

interface Finding {
  readonly fix: string;
  readonly problem: string;
}

export interface GateDependencies {
  // The content root: documents, skills, comprehension sets, and receipts live under it.
  readonly agentsRoot: string;
  // Reports whether the model host socket is ready; without it the socket file itself is polled.
  readonly awaitHostReady?: (socketPath: string) => Promise<boolean>;
  // Finalizes one catalog record run atomically: its own receipt payload and its ledger row
  // under one exclusive lock, so a wave never loses a row or pins a stale receipt.
  readonly catalogFinalize?: (request: CatalogFinalizeRequest) => Promise<void>;
  readonly executor: CommandExecutor;
  // Free bytes on this machine, sampled once per record run by the concurrency probe.
  readonly freeMemory: () => number;
  // Bytes one resident reader instance costs at the largest context capacity.
  readonly instanceEstimateBytes: () => Promise<number>;
  readonly listDirectory: (directory: string) => Promise<readonly DirectoryItem[]>;
  readonly makeTempDir: () => Promise<string>;
  readonly now: () => Date;
  readonly readText: (file: string) => Promise<string | undefined>;
  readonly sha256: (text: string) => string;
  // Spawns the reader host child for a run; a harness injects a fake so no host process starts.
  readonly spawnHost?: HostSpawner;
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

export interface RecordOptions {
  readonly allowEqualReason?: string;
  // Reader host concurrency overrides; absent means the measured probe decides.
  readonly clientBatch?: number;
  readonly guardOnly?: boolean;
  readonly instances?: number;
  readonly rebaselineReason?: string;
  readonly swapReason?: string;
}

const PACKAGE_ROOT = agentsRootOf(path.dirname(fileURLToPath(import.meta.url)));

const activeTrainIds = (set: ProbeSet): readonly string[] =>
  (set.queries ?? [])
    .filter((query) => query.split === 'train' && query.retired === undefined)
    .map((query) => query.id);

// The atom layer reads and writes through the gate's own text boundary, so a record run under a
// test or a project-local root touches exactly the files the gate dependencies expose.
const atomSystem = (deps: GateDependencies) => ({
  exists: async (file: string) => (await deps.readText(file)) !== undefined,
  mkdir: async () => undefined,
  readFile: async (file: string) => {
    const text = await deps.readText(file);
    if (text === undefined) {
      throw new Error(`ENOENT ${file}`);
    }
    return text;
  },
  writeFile: async (file: string, content: string) => deps.writeText(file, content),
});

// Rebuilds the maps, manifests, and source fingerprints of the one owner whose comprehension set
// serves the target, then audits them: a stale map can no longer reach the reader.
const atomFindings = async (
  target: GateTarget,
  deps: GateDependencies,
): Promise<readonly Finding[]> => {
  const fileSystem = atomSystem(deps);
  const ownerId = await ownerIdOfSet(fileSystem, deps.agentsRoot, target.setPath).catch(
    () => undefined,
  );
  if (ownerId === undefined) {
    deps.write(
      `ATOMS ${target.document}: no atom owner serves ${target.setPath}; refresh skipped.\n`,
    );
    return [];
  }
  await rebuildAtomMaps(fileSystem, deps.agentsRoot, { ownerId, write: true });
  const audits = await auditAtoms(fileSystem, deps.agentsRoot, ownerId);
  return audits.flatMap((audit) => [
    ...audit.findings
      .filter((finding) => finding.severity === 'error')
      .map((finding) => ({
        fix:
          finding.kind === 'orphan-probe'
            ? `make probe ${finding.probeId} quote a sentence of ${finding.source}, or retire it in ${target.setPath}`
            : `resolve it in ${finding.source}, then record again`,
        problem: `${audit.ownerId}: ${finding.source}: ${finding.kind} ${finding.detail}`,
      })),
  ]);
};

export const defaultDependencies = (agentsRoot = PACKAGE_ROOT): GateDependencies => ({
  agentsRoot,
  executor: bunExecutor,
  freeMemory: freeMemoryOf,
  instanceEstimateBytes: instanceEstimateBytesOf,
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
  sha256: sha256Hex,
  spawnHost: hostSpawner,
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

const formatFindings = async (
  target: GateTarget,
  deps: GateDependencies,
): Promise<readonly Finding[]> => {
  const formatted = await deps.executor({
    args: ['x', 'biome', 'format', target.document],
    command: 'bun',
    cwd: deps.agentsRoot,
  });
  return formatted.code === 0
    ? []
    : [
        {
          fix: `bun x biome format --write ${target.document}`,
          problem: `${target.document} is not Biome-formatted.`,
        },
      ];
};

const isCustomRoot = (deps: GateDependencies): boolean => deps.agentsRoot !== deps.toolsRoot;

const missingInput = (
  target: GateTarget,
  documentText: string | undefined,
  setText: string | undefined,
): string | undefined =>
  documentText === undefined || setText === undefined
    ? `${target.document}: missing document or comprehension set ${target.setPath}`
    : undefined;

const optionValue = (args: readonly string[], flag: string): string | undefined => {
  const index = args.indexOf(flag);
  const value = index === -1 ? undefined : args[index + 1];
  return value?.startsWith('--') ? undefined : value;
};

const policyOf = (options: RecordOptions): Omit<DecidePolicy, 'fingerprintChanged'> => ({
  allowEqualReason: options.allowEqualReason,
  rebaselineReason: options.rebaselineReason,
  swapReason: options.swapReason,
});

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
      path.join(deps.toolsRoot, 'scripts', 'evals', 'reader', 'index.ts'),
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

// The reflow-band rule is the reader preflight's own; only its reflow-width verdict is read here.
const reflowFindings = async (
  target: GateTarget,
  documentText: string,
  deps: GateDependencies,
): Promise<readonly Finding[]> =>
  (
    await preflight({ document: target.document }, documentText, {
      countTokens: async () => 'token count is not part of the pre-pass',
      readText: deps.readText,
    })
  )
    .filter(({ check }) => check === 'reflow-width')
    .map(({ reason }) => ({
      fix: `bun scripts/reflow.ts ${target.document} --band --write`,
      problem: reason,
    }));

// One pass over every deterministic check, so the owner sees all findings at once.
const prepass = async (
  target: GateTarget,
  documentText: string,
  deps: GateDependencies,
): Promise<readonly Finding[]> => [
  ...(await atomFindings(target, deps)),
  ...(await reflowFindings(target, documentText, deps)),
  ...(await formatFindings(target, deps)),
];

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
  const findings = await prepass(target, documentText, deps);
  if (findings.length > 0) {
    deps.write(
      `PREFLIGHT ${target.document}: ${findings.length} deterministic finding(s); fix all, then record again.\n${findings.map(({ fix, problem }) => `  - ${problem} fix: ${fix}`).join('\n')}\n`,
    );
    return false;
  }
  const previous = previousText === undefined ? undefined : parseReceipt(previousText);
  const measured = await orRejected(() => measureDocument(target, deps));
  if ('rejected' in measured) {
    deps.write(`${measured.rejected}\n`);
    return false;
  }
  const { measurement } = measured;
  const checked = await recordCounterfactual(
    { document: target.document, documentText, setText, work: measured.work },
    deps,
  );
  const candidate: Target = {
    answerer: currentFingerprint(),
    evidence: checked.result && {
      counterfactual: { probes: checked.result.probes, seed: checked.result.seed },
    },
    policy: { ...policyOf(options), core: policy.core },
    probeSet: { path: target.setPath, sha256: deps.sha256(setText) },
    subject: { path: target.document, sha256: deps.sha256(documentText) },
  };
  const verdict = withProblems(judge(candidate, measurement, previous), checked.problems);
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
  const receipt = receiptFor(candidate, measurement, previous, verdict.decision, deps.sha256);
  await deps.writeText(path.join(deps.agentsRoot, target.receiptPath), receiptText(receipt));
  deps.write(`ACCEPTED ${target.document} (${score}) as ${verdict.decision}\n`);
  deps.write(await diagnose(target, measured, setText, deps));
  return true;
};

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

// One reader run over every candidate source in a batch request; writes no receipt.
export const evaluateBatchText = (requestText: string, deps: GateDependencies) =>
  evaluateBatch(requestText, deps, {
    fingerprint: currentFingerprint,
    measurementOf,
    targetOf: (document) => targetOf(document, deps),
  });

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
      ? recordGuardOnly(target, deps, currentFingerprint(), parseReceipt)
      : recordTarget(target, options, deps));
  } catch (error) {
    deps.write(`FAILED ${token}: ${errorMessage(error)}\n`);
    return false;
  }
};

export const usage = (): string =>
  'Usage: bun <agents-root>/scripts/evals/index.ts verify [--agents-root <absolute-path>]; '
  + 'bun <agents-root>/scripts/evals/index.ts record [--agents-root <absolute-path>] '
  + '[--allow-equal <reason>] [--rebaseline <reason>] [--allow-swap <reason>] ';
'[--guard-only] [--instances <positive-integer>] [--client-batch <positive-integer>] '
  + '[<instruction-path> | descriptions]...';
+'bun <agents-root>/scripts/evals/index.ts record --dry-run --candidates <absolute-request-json> [<absolute-output-json>] '
  + '(score up to 3 candidate sources per document in one reader run; writes no receipt); '
  + 'record first refreshes the target owner atom maps and fingerprints, then lists every deterministic finding with its fix before any reader run, and retries a regressed counterfactual once with a fresh seed; '
  + 'bun <agents-root>/scripts/evals/index.ts verify --package [<instruction-path>]... '
  + '(compare the changed instruction documents with HEAD: no net Gemma token growth and no lost atom); '
  + 'bun <agents-root>/scripts/evals/index.ts calibrate <owner-id>... [--write] '
  + '(mutate selected atoms, record which probes flip, and with --write store it in the atom maps) '
  + '--agents-root selects the content root (documents, skills, sets, receipts) for a '
  + 'project-local agents root; scripts still run from the gate package. '
  + 'The routing of skill descriptions is gated only for the default global root: '
  + 'with --agents-root, verify skips it and record rejects `descriptions`.';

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

export const parseRecordArguments = (
  args: readonly string[],
): { readonly documents: readonly string[]; readonly options: RecordOptions } => {
  const overrides = concurrencyOverrides(args);
  const options: RecordOptions = {
    allowEqualReason: optionValue(args, '--allow-equal'),
    ...(overrides.clientBatch === undefined ? {} : { clientBatch: overrides.clientBatch }),
    guardOnly: args.includes('--guard-only'),
    ...(overrides.instances === undefined ? {} : { instances: overrides.instances }),
    rebaselineReason: optionValue(args, '--rebaseline'),
    swapReason: optionValue(args, '--allow-swap'),
  };
  for (const flag of ['--allow-equal', '--rebaseline', '--allow-swap']) {
    if (args.includes(flag) && !optionValue(args, flag)?.trim()) {
      throw new Error(`${flag} needs a written reason. ${usage()}`);
    }
  }
  const values = new Set([options.allowEqualReason, options.rebaselineReason, options.swapReason]);
  // Every flag that carries a value consumes the token after it, so a bare filter on '--' would
  // leave '--instances 2' behind as a document named '2' and record a bogus target.
  const valueFlags = new Set([
    '--allow-equal',
    '--allow-swap',
    '--client-batch',
    '--instances',
    '--rebaseline',
  ]);
  const documents = args.filter((arg, index) => {
    const previous = args[index - 1];
    return (
      !valueFlags.has(arg)
      && !(previous !== undefined && valueFlags.has(previous))
      && !arg.startsWith('--')
      && !values.has(arg)
    );
  });
  return { documents, options };
};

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
    return [unreadableReceipt(receiptText, target.receiptPath)];
  }
  return [
    ...staleProblems(receipt, { documentText, setText }, deps),
    ...recordedProblems(
      receipt,
      {
        aggregate: false,
        fingerprint: currentFingerprint(),
        ids: activeTrainIds(JSON.parse(setText) as ProbeSet),
      },
      deps.sha256,
    ),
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

const recordCommand = async (args: readonly string[], deps: GateDependencies): Promise<number> => {
  const parsed = parseRecordArguments(args);
  if (isCustomRoot(deps) && parsed.documents.includes(ROUTING_TOKEN)) {
    throw new Error(
      `${ROUTING_TOKEN} is gated only for the default root, not with ${AGENTS_ROOT_FLAG}.`,
    );
  }
  return record(parsed.documents, parsed.options, deps);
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
        + 'Run `bun scripts/evals/index.ts record` where a GPU adapter exists.\n',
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
    return recordCommand(rest, deps);
  }
  throw new Error(usage());
};

export const createCommand = (makeDeps?: () => GateDependencies): CommandDeclaration<unknown> =>
  buildCommand(run, makeDeps ?? defaultDependencies);

export const command = createCommand();
