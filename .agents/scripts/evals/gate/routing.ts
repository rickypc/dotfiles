import path from 'node:path';
import { keptSkillDirectoryNames } from '../../../utils/scan-ignore.js';
import { corpusRelativeForRecorded, recordedRelativeFor } from '../corpus.js';
import type { Measurement, Verdict } from '../engine/decide.js';
import { canonicalize } from '../engine/seal.js';
import {
  judge,
  parseReceipt,
  type Receipt,
  type ReceiptEvidence,
  receiptFor,
  receiptSealed,
  receiptText,
  recordedProblems,
  type Target,
  unreadableReceipt,
} from '../engine/target.js';
import { MAX_CONTEXT_TOKENS } from '../reader/index.js';
import {
  type CatalogFinalizeRequest,
  defaultRecordLedgerDependencies,
  finalizeCatalogRun,
} from '../record-ledger.js';
import {
  type ConcurrencyOverrides,
  type ConcurrencyPlan,
  concurrencyProbeLine,
  planConcurrency,
} from './concurrency.js';
import { dispatchWithHost, hostSocketPathFor } from './host-dispatch.js';
import type { GateDependencies, RecordOptions } from './index.js';
import {
  DESCRIPTION_PREFIX,
  isGlobalAgentsRoot,
  ROUTING_TOKEN,
  recordedRoutingReceiptPathFor,
  routingReceiptPathFor,
  routingSkillTarget,
} from './paths.js';

import { catalogSha, currentFingerprint, measureDocument } from './reader.js';
import type {
  CatalogManifest,
  PortableCatalogRunEvidence,
  ReaderGeneration,
  ReaderGenerationSummary,
} from './routing-evidence.js';
import {
  CATALOG_MANIFEST_PATH,
  CATALOG_OWNER_ID,
  catalogActivationStabilityProblems,
  catalogLedgerEntriesOf,
  catalogManifestOf,
  catalogRunArtifacts,
  objectFromJson,
  readerGenerationsFor,
} from './routing-evidence.js';

type AcceptedRoutingCandidate = Omit<RoutingCandidate, 'verdict'> & {
  readonly verdict: Extract<Verdict, { readonly accepted: true }>;
};

interface CentralRoutingInputs extends RoutingInputsBase {
  readonly catalogLedgerEntries: readonly Record<string, unknown>[];
  readonly catalogLedgerPath: string;
  readonly catalogLedgerText: string;
  readonly catalogManifest: CatalogManifest;
  readonly catalogManifestPath: string;
  readonly catalogManifestSha256: string;
  readonly source: 'central';
}

interface PackageRoutingInputs extends RoutingInputsBase {
  readonly source: 'package';
}

type RoutingCandidate = Awaited<ReturnType<typeof evaluateRoutingCandidate>>;

type RoutingInputs = CentralRoutingInputs | PackageRoutingInputs;

interface RoutingInputsBase {
  readonly catalogHash: string;
  readonly setSha: string;
  readonly sets: ReadonlyMap<string, string>;
  readonly skills: readonly string[];
}

interface RoutingMeasured {
  readonly answers: string;
  readonly bundle: string;
  readonly measurement: Measurement;
  readonly rawReplies: string;
  readonly readerLog: string;
  readonly skill: string;
  readonly work: string;
}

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

const activeTrainIds = (setText: string): readonly string[] =>
  (
    JSON.parse(setText) as { queries: readonly { id: string; retired?: unknown; split?: string }[] }
  ).queries
    .filter((query) => query.split === 'train' && query.retired === undefined)
    .map((query) => query.id);

const awaitHostReadyFor = (
  deps: GateDependencies,
  socketPath: string,
): (() => Promise<boolean>) | undefined => {
  const check = deps.awaitHostReady;
  return check === undefined ? undefined : async () => check(socketPath);
};

// One resource probe per record run: the instance budget follows the owner's 25% buffer rule, the
// flags override it, and the plan reaches the stderr as a single line.
const concurrencyFor = async (
  deps: GateDependencies,
  overrides: ConcurrencyOverrides,
): Promise<ConcurrencyPlan> => {
  const freeBytes = deps.freeMemory();
  const instanceEstimateBytes = await deps.instanceEstimateBytes();
  const probe = planConcurrency({ freeBytes, instanceEstimateBytes });
  const plan: ConcurrencyPlan = {
    clientBatch: overrides.clientBatch ?? probe.clientBatch,
    instances: overrides.instances ?? probe.instances,
  };
  deps.write(
    `${concurrencyProbeLine({
      freeBytes,
      instanceEstimateBytes,
      plan,
      source:
        overrides.clientBatch === undefined && overrides.instances === undefined
          ? 'probe'
          : 'flags',
    })}\n`,
  );
  return plan;
};

/** The record route’s default finalize: the record ledger lock, on the real filesystem. */
export const defaultCatalogFinalize = (request: CatalogFinalizeRequest): Promise<void> =>
  finalizeCatalogRun(defaultRecordLedgerDependencies(), request);

const appendCatalogLedger = async (
  inputs: CentralRoutingInputs,
  run: {
    readonly portableRunEvidence: PortableCatalogRunEvidence;
    readonly portableRunEvidenceSha256: string;
    readonly readerGenerationSummary: ReaderGenerationSummary;
    readonly recordedAt: string;
    readonly runId: string;
    readonly runPath: string;
    readonly runText: string;
    readonly runSha256: string;
  },
  receiptText: string,
  receiptPath: string,
  measurement: Measurement,
  deps: GateDependencies,
): Promise<void> => {
  const ledgerPath = inputs.catalogLedgerPath;
  const _ledgerText = inputs.catalogLedgerText;
  const manifestPath = inputs.catalogManifestPath;
  const manifestSha256 = inputs.catalogManifestSha256;
  const row = canonicalize({
    fingerprints: {
      activationQueriesSha256: inputs.setSha,
      catalogDescriptionsSha256: inputs.catalogHash,
    },
    kind: 'activation-run',
    manifestPath,
    manifestSha256,
    measurement: {
      trainFailed: measurement.trainFailed.length,
      trainPassed: measurement.trainPassed.length,
      trainTotal: measurement.trainFailed.length + measurement.trainPassed.length,
      validationPassed: measurement.validationPassed,
      validationTotal: measurement.validationTotal,
    },
    ownerId: CATALOG_OWNER_ID,
    portableRunEvidence: run.portableRunEvidence,
    portableRunEvidenceSha256: run.portableRunEvidenceSha256,
    readerGenerationSummary: run.readerGenerationSummary,
    receiptPath,
    receiptSha256: deps.sha256(receiptText),
    recordedAt: run.recordedAt,
    runId: run.runId,
    runReferenceSha256: run.runSha256,
    schema: 1,
  });
  // A wave finalizes several runs at once, so the run reference stays per-run and the receipt
  // payload and the ledger row land together under the record ledger lock: the row is read back
  // inside the lock, never from the text this run started with, and the receipt the latest row
  // pins is the receipt that row wrote.
  await deps.writeText(run.runPath, run.runText);
  const receiptFile = path.join(deps.agentsRoot, corpusRelativeForRecorded(receiptPath));
  const finalize = deps.catalogFinalize ?? defaultCatalogFinalize;
  await finalize({
    ledgerPath: path.join(deps.agentsRoot, corpusRelativeForRecorded(ledgerPath)),
    lockPath: `${receiptFile}.lock`,
    receiptPath: receiptFile,
    receiptText,
    row: row as object,
  });
};

// The host binds its socket before it answers, so a run waits for that file inside the run
// temp directory; a harness that injects its own readiness check overrides the real probe.
/** The record route’s default finalize: the record ledger lock, on the real filesystem. */

const isAcceptedRoutingCandidate = (
  candidate: RoutingCandidate,
): candidate is AcceptedRoutingCandidate => candidate.verdict.accepted;

// One pass over every skill: clients run in probe-computed batches, each asking the host at
// `hostPath` when one serves the run and loading its own model when none does.
const measureInBatches = async (
  skills: readonly string[],
  deps: GateDependencies,
  central: boolean,
  clientBatch: number,
  hostPath?: string,
): Promise<readonly RoutingMeasured[]> => {
  const parts: RoutingMeasured[] = [];
  for (let start = 0; start < skills.length; start += clientBatch) {
    const batch = skills.slice(start, start + clientBatch);
    parts.push(
      ...(await Promise.all(
        batch.map(async (skill) => ({
          ...(await measureDocument(routingSkillTarget(skill, central), deps, hostPath)),
          skill,
        })),
      )),
    );
  }
  return parts;
};

// The record run owns exactly one host: spawn it once, serve every skill through it, and let the
// dispatch's finally block kill it and remove the socket. A host that cannot spawn or become ready
// reports itself instead of throwing, so the run falls back to the embedded per-process mode with
// the same computed batch.
export const measureRouting = async (
  skills: readonly string[],
  deps: GateDependencies,
  overrides: ConcurrencyOverrides,
): Promise<readonly RoutingMeasured[]> => {
  const central = isGlobalAgentsRoot(deps.agentsRoot);
  const plan = await concurrencyFor(deps, overrides);
  const spawn = deps.spawnHost;
  if (spawn === undefined) {
    return await measureInBatches(skills, deps, central, plan.clientBatch);
  }
  const socketPath = hostSocketPathFor(await deps.makeTempDir());
  const dispatched = await dispatchWithHost({
    body: (path) => measureInBatches(skills, deps, central, plan.clientBatch, path),
    capacity: MAX_CONTEXT_TOKENS,
    command: 'bun',
    instances: plan.instances,
    ready: awaitHostReadyFor(deps, socketPath),
    socketPath,
    spawn,
    toolsRoot: deps.toolsRoot,
  });
  return dispatched.hostFailed
    ? await measureInBatches(skills, deps, central, plan.clientBatch)
    : (dispatched.value ?? []);
};

const mergeRouting = (
  skills: readonly string[],
  parts: readonly RoutingMeasured[],
): Measurement => ({
  trainFailed: parts.flatMap((part, index) =>
    part.measurement.trainFailed.map((id) => `${skills[index]}/${id}`),
  ),
  trainPassed: parts.flatMap((part, index) =>
    part.measurement.trainPassed.map((id) => `${skills[index]}/${id}`),
  ),
  validationPassed: parts.reduce((sum, part) => sum + part.measurement.validationPassed, 0),
  validationTotal: parts.reduce((sum, part) => sum + part.measurement.validationTotal, 0),
});

const migratedBaselineMatches = (
  receipt: Receipt,
  receiptText: string,
  inputs: CentralRoutingInputs,
  deps: GateDependencies,
): boolean => {
  const baseline = inputs.catalogManifest.migratedBaseline;
  const entry = inputs.catalogLedgerEntries.find((item) => item.runId === baseline?.runId);
  return (
    baseline !== undefined
    && entry !== undefined
    && inputs.catalogLedgerEntries.at(-1) === entry
    && receipt.catalogManifestSha256 === undefined
    && receipt.runId === undefined
    && receipt.runReferenceSha256 === undefined
    && receipt.documentSha256 === inputs.catalogHash
    && receipt.setSha256 === inputs.setSha
    && baseline.receiptPath === recordedRoutingReceiptPathFor(true)
    && baseline.receiptSha256 === deps.sha256(receiptText)
    && entry.kind === 'migrated-baseline'
    && entry.receiptPath === baseline.receiptPath
    && entry.receiptSha256 === baseline.receiptSha256
    && entry.manifestSha256 === inputs.catalogManifestSha256
  );
};

const catalogReceiptProblems = (
  receipt: Receipt,
  receiptText: string,
  inputs: RoutingInputs,
  deps: GateDependencies,
): Promise<string[]> => {
  if (inputs.source === 'package') {
    return Promise.resolve([]);
  }
  if (migratedBaselineMatches(receipt, receiptText, inputs, deps)) {
    return Promise.resolve([
      `Catalog activation stability needs ${inputs.catalogManifest.activationRuns ?? 5} fresh current runs; the migrated baseline is historical only.`,
    ]);
  }
  const problems: string[] = [];
  if (receipt.catalogManifestSha256 !== inputs.catalogManifestSha256) {
    problems.push('The catalog receipt does not match the current catalog manifest.');
  }
  if (typeof receipt.runId !== 'string' || typeof receipt.runReferenceSha256 !== 'string') {
    problems.push('The catalog receipt has no run id or sealed run reference.');
    return Promise.resolve(problems);
  }
  const entry = inputs.catalogLedgerEntries.find((item) => item.runId === receipt.runId);
  if (
    entry === undefined
    || inputs.catalogLedgerEntries.at(-1) !== entry
    || entry.kind !== 'activation-run'
    || entry.manifestSha256 !== inputs.catalogManifestSha256
    || entry.receiptPath !== inputs.catalogManifest.artifacts.activationReceipt
    || entry.receiptSha256 !== deps.sha256(receiptText)
    || entry.runReferenceSha256 !== receipt.runReferenceSha256
  ) {
    problems.push('The catalog receipt has no matching latest ledger and run-reference entry.');
  }
  return problems.length > 0
    ? Promise.resolve(problems)
    : catalogActivationStabilityProblems(inputs);
};

const queriesOf = (
  setText: string,
): readonly {
  readonly evidence?: string;
  readonly expected?: string;
  readonly id: string;
  readonly query?: string;
  readonly should_trigger?: boolean;
}[] => (JSON.parse(setText) as { queries: readonly { id: string }[] }).queries;

const failureEntries = async (
  measured: RoutingMeasured,
  setText: string,
  skill: string,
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
    const expected = probe?.should_trigger ? skill : `anything but ${skill}`;
    const reply = given.get(id);
    return {
      expected,
      given: reply ?? '',
      id,
      query: probe?.query ?? '',
      rawReply: rawReplies.get(id),
    };
  });
};

const diagnose = async (
  skill: string,
  measured: RoutingMeasured,
  setText: string,
  deps: GateDependencies,
): Promise<string> => {
  const failures = await failureEntries(measured, setText, skill, deps);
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
  const blocks = failures.map((failure) => {
    return [
      `--- ${failure.id}: expected ${failure.expected}, the reader answered ${failure.given}`,
      failure.query,
      `Source rule: the description of ${skill} in the router catalog`,
      `Reader's original reply: ${JSON.stringify(failure.rawReply ?? '(not captured)')}`,
      `Reader's view: ${suggestions.get(failure.id) ?? '(no suggestion available)'}`,
    ].join('\n');
  });
  const subject = `${DESCRIPTION_PREFIX}${skill}`;
  const advice =
    'Rewrite the description so a router picks this skill for these queries and no other skill does, then record again.';
  const odd = measured.readerLog
    .split('\n')
    .filter((line) => line.includes('unparseable reply'))
    .slice(0, 5);
  const replies =
    odd.length > 0
      ? `Replies the reader gave that were not a skill name or letter:\n${odd.join('\n')}\n`
      : '';
  return `DIAGNOSIS ${subject}: failing train probes. ${advice}\n${blocks.join('\n')}\n${replies}`;
};

const readCatalogState = async (
  skills: readonly string[],
  deps: GateDependencies,
): Promise<
  Omit<CentralRoutingInputs, 'catalogHash' | 'setSha' | 'sets' | 'skills' | 'source'> | string
> => {
  const catalogManifestPath = CATALOG_MANIFEST_PATH;
  const manifestText = await deps.readText(
    path.join(deps.agentsRoot, corpusRelativeForRecorded(catalogManifestPath)),
  );
  if (manifestText === undefined || manifestText.trim() === '') {
    return `Catalog manifest is missing or blank at ${catalogManifestPath}.`;
  }
  const manifestValue = objectFromJson(manifestText);
  if (manifestValue === undefined) {
    return `Catalog manifest at ${catalogManifestPath} is malformed JSON.`;
  }
  const manifest = catalogManifestOf(manifestValue, skills);
  if (typeof manifest === 'string') {
    return manifest;
  }
  const manifestSha256 = deps.sha256(manifestText);
  const catalogLedgerPath = manifest.artifacts.ledger;
  const catalogLedgerText = await deps.readText(
    path.join(deps.agentsRoot, corpusRelativeForRecorded(catalogLedgerPath)),
  );
  if (catalogLedgerText === undefined) {
    return `Catalog ledger is missing at ${catalogLedgerPath}.`;
  }
  const catalogLedgerEntries = await catalogLedgerEntriesOf(
    catalogLedgerText,
    manifest,
    manifestSha256,
    deps,
  );
  return typeof catalogLedgerEntries === 'string'
    ? catalogLedgerEntries
    : {
        catalogLedgerEntries,
        catalogLedgerPath,
        catalogLedgerText,
        catalogManifest: manifest,
        catalogManifestPath,
        catalogManifestSha256: manifestSha256,
      };
};

const readRoutingInputs = async (deps: GateDependencies): Promise<RoutingInputs | string> => {
  const central = isGlobalAgentsRoot(deps.agentsRoot);
  const skills = await activationSkills(deps);
  const firstSkill = skills[0];
  if (firstSkill === undefined) {
    return 'No skills found under skills/.';
  }
  const sets = await Promise.all(
    skills.map((skill) =>
      deps.readText(path.join(deps.agentsRoot, routingSkillTarget(skill, central).setPath)),
    ),
  );
  const missingIndex = sets.indexOf(undefined);
  if (missingIndex >= 0) {
    const skill = skills[missingIndex] ?? '';
    const missingSetPath = routingSkillTarget(skill, central).setPath;
    return `No trigger query set at ${recordedRelativeFor(missingSetPath)}; create it before editing.`;
  }
  const catalogState = central ? await readCatalogState(skills, deps) : undefined;
  if (typeof catalogState === 'string') {
    return catalogState;
  }
  const setMap = new Map(skills.map((skill, index) => [skill, sets[index] ?? ''] as const));
  const catalogHash = await catalogSha(deps, skills);
  if (catalogHash === undefined) {
    return 'Could not read the skill catalog from `train bundle`.';
  }
  const setSha = deps.sha256(skills.map((skill) => `${skill}\0${setMap.get(skill)}`).join('\n'));
  const shared = { catalogHash, setSha, sets: setMap, skills };
  return central
    ? {
        ...(catalogState as Omit<CentralRoutingInputs, keyof RoutingInputsBase | 'source'>),
        ...shared,
        source: 'central',
      }
    : { ...shared, source: 'package' };
};

const prepareRoutingRecord = async (
  deps: GateDependencies,
): Promise<
  | {
      readonly inputs: RoutingInputs;
      readonly previous?: Receipt;
      readonly previousText?: string;
      readonly migrated: boolean;
    }
  | string
> => {
  const inputs = await readRoutingInputs(deps);
  if (typeof inputs === 'string') {
    return inputs;
  }
  const receiptPath = routingReceiptPathFor(inputs.source === 'central');
  const previousText = await deps.readText(path.join(deps.agentsRoot, receiptPath));
  const previous = previousText === undefined ? undefined : parseReceipt(previousText);
  if (previousText !== undefined && previous === undefined) {
    return 'the existing catalog receipt is malformed; preserve it and repair its owner evidence before recording.';
  }
  if (previous !== undefined && !receiptSealed(previous, deps.sha256)) {
    return 'the existing catalog receipt seal does not match.';
  }
  const migrated =
    inputs.source === 'central'
    && previous !== undefined
    && previousText !== undefined
    && migratedBaselineMatches(previous, previousText, inputs, deps);
  if (
    inputs.source === 'central'
    && inputs.catalogManifest.migratedBaseline !== undefined
    && previousText === undefined
  ) {
    return 'the manifest-declared migrated baseline receipt is missing.';
  }
  return { inputs, migrated, previous, previousText };
};

const routingDiagnosis = async (
  inputs: RoutingInputs,
  parts: readonly RoutingMeasured[],
  deps: GateDependencies,
): Promise<string> => {
  const blocks: string[] = [];
  for (const [index, skill] of inputs.skills.entries()) {
    const part = parts[index];
    if (part !== undefined && part.measurement.trainFailed.length > 0) {
      blocks.push(await diagnose(skill, part, inputs.sets.get(skill) ?? '', deps));
    }
  }
  return blocks.join('');
};

const rejectRoutingCandidate = async (
  inputs: RoutingInputs,
  candidate: Awaited<ReturnType<typeof evaluateRoutingCandidate>>,
  deps: GateDependencies,
): Promise<boolean> => {
  deps.write(
    `REJECTED ${ROUTING_TOKEN} (${candidate.score})\n${candidate.verdict.problems.map((problem) => `  - ${problem}`).join('\n')}\n`,
  );
  deps.write(await routingDiagnosis(inputs, candidate.parts, deps));
  return false;
};

const routingIds = (inputs: RoutingInputs): readonly string[] =>
  inputs.skills.flatMap((skill) =>
    activeTrainIds(inputs.sets.get(skill) ?? '{}').map((id) => `${skill}/${id}`),
  );

const routingScore = (skills: readonly string[], parts: readonly RoutingMeasured[]): string =>
  skills
    .map((skill, index) => {
      const part = parts[index]?.measurement;
      const train = (part?.trainPassed.length ?? 0) + (part?.trainFailed.length ?? 0);
      return `${skill} ${part?.trainPassed.length ?? 0}/${train}`;
    })
    .join(', ');

// The routing target: one subject (the catalog), every skill's trigger queries as the probe set, the
// router build as the answerer, and a total-score comparison because one edit moves every skill.
const routingTarget = (
  inputs: RoutingInputs,
  options: RecordOptions,
  evidence?: ReceiptEvidence,
  evidenceChanged?: boolean,
): Target => ({
  answerer: currentFingerprint(true),
  evidence,
  evidenceChanged,
  policy: {
    aggregate: true,
    allowEqualReason: options.allowEqualReason,
    rebaselineReason: options.rebaselineReason,
  },
  probeSet: {
    path:
      inputs.source === 'central'
        ? 'evals/skills/*/trigger-queries.json'
        : 'skills/*/evals/trigger-queries.json',
    sha256: inputs.setSha,
  },
  subject: { path: 'skills/*/SKILL.md', sha256: inputs.catalogHash },
});

const acceptRoutingCandidate = async (
  inputs: RoutingInputs,
  previous: Receipt | undefined,
  options: RecordOptions,
  candidate: AcceptedRoutingCandidate,
  deps: GateDependencies,
): Promise<boolean> => {
  const central = inputs.source === 'central';
  const receiptPath = routingReceiptPathFor(central);
  const recordedReceiptPath = recordedRoutingReceiptPathFor(central);
  let readerGenerations: readonly ReaderGeneration[] = [];
  if (central) {
    const evidence = await readerGenerationsFor(
      inputs.skills,
      candidate.parts,
      currentFingerprint(true),
      deps,
    );
    if (typeof evidence === 'string') {
      deps.write(`${ROUTING_TOKEN}: ${evidence}\n`);
      return false;
    }
    readerGenerations = evidence;
  }
  const run =
    inputs.source === 'central'
      ? {
          artifacts: catalogRunArtifacts(
            inputs,
            candidate.measurement,
            readerGenerations,
            recordedReceiptPath,
            deps,
          ),
          inputs,
        }
      : undefined;
  const evidence: ReceiptEvidence | undefined =
    run === undefined
      ? undefined
      : {
          catalogManifestSha256: run.inputs.catalogManifestSha256,
          runId: run.artifacts.runId,
          runReferenceSha256: run.artifacts.runSha256,
        };
  const receipt = receiptFor(
    routingTarget(inputs, options, evidence),
    candidate.measurement,
    previous,
    candidate.verdict.decision,
    deps.sha256,
  );
  const stored = receiptText(receipt);
  if (run !== undefined) {
    await appendCatalogLedger(
      run.inputs,
      run.artifacts,
      stored,
      recordedReceiptPath,
      candidate.measurement,
      deps,
    );
  }
  // The central run already wrote its receipt inside the finalize; every other route writes it here.
  if (run === undefined) {
    await deps.writeText(path.join(deps.agentsRoot, receiptPath), stored);
  }
  deps.write(`ACCEPTED ${ROUTING_TOKEN} (${candidate.score}) as ${candidate.verdict.decision}\n`);
  deps.write(await routingDiagnosis(inputs, candidate.parts, deps));
  return true;
};

const evaluateRoutingCandidate = async (
  inputs: RoutingInputs,
  previous: Receipt | undefined,
  migrated: boolean,
  options: RecordOptions,
  deps: GateDependencies,
): Promise<{
  readonly measurement: Measurement;
  readonly parts: readonly RoutingMeasured[];
  readonly score: string;
  readonly verdict: Verdict;
}> => {
  const parts = await measureRouting(inputs.skills, deps, options);
  const measurement = mergeRouting(inputs.skills, parts);
  const central = inputs.source === 'central';
  const evidenceChanged =
    previous !== undefined
    && central
    && !migrated
    && (previous.catalogManifestSha256 !== inputs.catalogManifestSha256
      || previous.setSha256 !== inputs.setSha);
  const verdict = judge(
    routingTarget(inputs, options, undefined, evidenceChanged),
    measurement,
    previous,
  );
  const total = measurement.trainPassed.length + measurement.trainFailed.length;
  return {
    measurement,
    parts,
    score: `train ${measurement.trainPassed.length}/${total}, validation ${measurement.validationPassed}/${measurement.validationTotal}; ${routingScore(inputs.skills, parts)}`,
    verdict,
  };
};

export const recordRouting = async (
  options: RecordOptions,
  deps: GateDependencies,
): Promise<boolean> => {
  const prepared = await prepareRoutingRecord(deps);
  if (typeof prepared === 'string') {
    deps.write(`${ROUTING_TOKEN}: ${prepared}\n`);
    return false;
  }
  const candidate = await evaluateRoutingCandidate(
    prepared.inputs,
    prepared.previous,
    prepared.migrated,
    options,
    deps,
  );
  if (isAcceptedRoutingCandidate(candidate)) {
    return acceptRoutingCandidate(prepared.inputs, prepared.previous, options, candidate, deps);
  }
  return rejectRoutingCandidate(prepared.inputs, candidate, deps);
};

export const verifyRouting = async (deps: GateDependencies): Promise<readonly string[]> => {
  const receiptPath = routingReceiptPathFor(isGlobalAgentsRoot(deps.agentsRoot));
  const inputs = await readRoutingInputs(deps);
  if (typeof inputs === 'string') {
    return [inputs];
  }
  const receiptText = await deps.readText(path.join(deps.agentsRoot, receiptPath));
  const receipt = receiptText === undefined ? undefined : parseReceipt(receiptText);
  if (receiptText === undefined || receipt === undefined) {
    return [unreadableReceipt(receiptText, receiptPath)];
  }
  const stale: string[] = [];
  if (receipt.documentSha256 !== inputs.catalogHash) {
    stale.push(
      'A skill description changed after the routing receipt was recorded; the router reads every description.',
    );
  }
  if (receipt.setSha256 !== inputs.setSha) {
    stale.push('A trigger query set changed after the routing receipt was recorded.');
  }
  return [
    ...stale,
    ...(await catalogReceiptProblems(receipt, receiptText, inputs, deps)),
    ...recordedProblems(
      receipt,
      { aggregate: true, fingerprint: currentFingerprint(true), ids: routingIds(inputs) },
      deps.sha256,
    ),
  ];
};
