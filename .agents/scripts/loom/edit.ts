/**
 * The `edit` verb: the candidate-first rewrite loop in two phases a single process never waits on.
 *
 * Phase one (no `--candidates`) prepares: the verb builds the channel prompt from the template and
 * the passage, writes the bundle a child session reads, and prints the child prompt and the answer
 * path. The executing agent spawns the child, which writes three labeled candidates to that path.
 *
 * Phase two (`--candidates <path>`) judges: the verb parses the candidate set, runs every channel
 * guard over every candidate, appends one ledger row, and returns the set with every verdict
 * attached. It never rewrites a passage, never writes the document, and never picks a winner: the
 * caller picks one candidate with `--pick`. Generation belongs to the child and judgment belongs to
 * the guards, so the filter is never the thing being filtered.
 *
 * No endpoint, credential, model identifier, or vendor literal is configured, read, or embedded.
 */

import * as nodePath from 'node:path';
import type { CommandBody, ParsedInput } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import type { FileSystem } from '../../utils/filesystem.js';
import {
  CANDIDATE_LABELS,
  candidatePromptFor,
  candidateResponseContract,
  type ParsedCandidate,
  parseCandidateSet,
} from '../../utils/quality-engine/channels/candidates.js';
import {
  backtickedSpansOf,
  lostNumbersOf,
  modalLossesOf,
  runChannelGuards,
} from '../../utils/quality-engine/channels/guards.js';
import type { ChannelId } from '../../utils/quality-engine/channels/spec-loader.js';
import { isChannelId, readChannelSpec } from '../../utils/quality-engine/channels/spec-loader.js';
import { appendLedgerRow } from '../../utils/quality-engine/ledger.js';
import { sha256Hex } from '../../utils/quality-engine/seal.js';
import { snapshotRootFor, writeSnapshot } from '../../utils/quality-engine/snapshots.js';
import { type BoundaryBundle, type BoundaryPrompt, boundaryChildPrompt } from './boundary.js';

export interface CandidateRow {
  readonly findings: readonly string[];
  readonly label: string;
  readonly selected: boolean;
  readonly text: string;
}

export interface EditData {
  readonly candidates: readonly CandidateRow[];
  readonly channel: string;
  readonly path: string;
}

export interface EditDependencies {
  readonly agentsRoot: string;
  /** Writes the bundle a child session reads and names the file the child answers into. */
  readonly bundleFor: (prompt: BoundaryPrompt) => Promise<BoundaryBundle>;
  readonly fileSystem: FileSystem;
}

interface EditRun {
  readonly agentsRoot: string;
  readonly channel: ChannelId;
  readonly input: ParsedInput;
  readonly passage: string;
  readonly spec: Awaited<ReturnType<typeof readChannelSpec>>;
  readonly target: string;
}

type InputHashes = Readonly<Record<keyof typeof INPUT_NAMES, string>>;

export interface PreparedData {
  readonly answerPath: string;
  readonly bundlePath: string;
  readonly channel: string;
  readonly childPrompt: string;
  readonly path: string;
}

/** The candidate set the child wrote, or the failure that names why it is not three candidates. */
const candidatesFrom = async (
  dependencies: EditDependencies,
  answer: string,
  channel: ChannelId,
): Promise<readonly ParsedCandidate[]> => {
  const parsed = parseCandidateSet(await dependencies.fileSystem.readFile(answer, 'utf8'));
  if (parsed.status !== 'parsed') {
    throw new CliError(
      `The ${channel} channel answer is not three distinct labeled candidates: ${parsed.problem}`,
      1,
      parsed,
    );
  }
  return parsed.candidates;
};

/** The channel the caller named, or the usage failure that names the three legal ids. */
const channelOf = (input: ParsedInput): ChannelId => {
  const channel = input.values.channel;
  if (typeof channel !== 'string' || !isChannelId(channel)) {
    throw new UsageError('edit needs --channel with one of: compress, matrix, deslop.');
  }
  return channel;
};

/**
 * The surrounding document context handed to the child with the passage.
 *
 * The in-session agent supplies the context, so `--context` is the caller's own text. When the
 * caller supplies none, the engine states the facts it already holds and never invents prose the
 * caller did not give it.
 */
const contextOf = (input: ParsedInput, target: string, channel: string): string => {
  const given = input.values.context;
  if (typeof given === 'string' && given.trim() !== '') {
    return given;
  }
  return [`document: ${target}`, `channel: ${channel}`].join('\n');
};

/** The prompt the child receives: the template, the passage, the context, and the reply shape. */
const boundaryPromptFor = (
  input: ParsedInput,
  channel: ChannelId,
  passage: string,
  spec: string,
  target: string,
): BoundaryPrompt => {
  const candidate = candidatePromptFor(channel, passage, spec);
  return {
    context: contextOf(input, target, channel),
    passage: candidate.passage,
    responseContract: candidateResponseContract(CANDIDATE_LABELS),
    spec: candidate.spec,
  };
};

/**
 * Every candidate with its guard verdicts, and the one the caller picked flagged.
 *
 * Protected spans, lost numbers, and lost modal force are derived from the passage the candidate
 * rewrites, so the guards protect exactly what the passage carries. The evidence document is the
 * passage itself for the compress and deslop channels, and the named evidence file for a matrix.
 */
const guardRowsFor = (
  channel: ChannelId,
  passage: string,
  candidates: readonly ParsedCandidate[],
  evidence: string | undefined,
  picked: unknown,
  mustSurvivePhrases: readonly string[],
): readonly CandidateRow[] =>
  candidates.map((candidate) => {
    const source = channel === 'matrix' ? evidence : passage;
    const run = runChannelGuards(channel, candidate.text, {
      modalLosses: modalLossesOf(passage, candidate.text),
      mustSurvivePhrases,
      numbers: lostNumbersOf(passage, candidate.text),
      protectedSpans: backtickedSpansOf(passage),
      ...(source === undefined ? {} : { source }),
    });
    return {
      findings: [...run.problems, ...run.undecided.map((entry) => `${entry.id}: ${entry.reason}`)],
      label: candidate.label,
      selected: picked === candidate.label,
      text: candidate.text,
    };
  });

/** Whether a value is a judged candidate set this verb produced, rather than another payload. */
const isEditData = (data: unknown): data is EditData =>
  typeof data === 'object'
  && data !== null
  && Array.isArray((data as { candidates?: unknown }).candidates)
  && typeof (data as { channel?: unknown }).channel === 'string'
  && typeof (data as { path?: unknown }).path === 'string';

/** Whether a value is the prepare-phase handoff this verb produced. */
const isPreparedData = (data: unknown): data is PreparedData =>
  typeof data === 'object'
  && data !== null
  && typeof (data as { answerPath?: unknown }).answerPath === 'string'
  && typeof (data as { childPrompt?: unknown }).childPrompt === 'string';

/**
 * The sentences the document's comprehension probes quote as evidence. The gate needs each one to
 * appear exactly once, so a rewrite must keep them verbatim.
 */
const probeEvidenceFor = async (
  { fileSystem }: EditDependencies,
  run: EditRun,
): Promise<readonly string[]> => {
  const match = /(?:^|\/)skills\/([\w-]+)\/(.+)\.md$/u.exec(
    nodePath.relative(run.agentsRoot, run.target),
  );
  if (match === null || run.channel === 'matrix') {
    return [];
  }
  const probes = nodePath.join(
    run.agentsRoot,
    'evals',
    'skills',
    match[1] ?? '',
    'comprehension',
    `${(match[2] ?? '').replaceAll('/', '-')}.json`,
  );
  if (!(await fileSystem.exists(probes))) {
    return [];
  }
  const parsed: { queries?: readonly { evidence?: unknown }[] } = JSON.parse(
    await fileSystem.readFile(probes, 'utf8'),
  );
  const squashed = run.passage.replace(/\s+/gu, ' ');
  return (parsed.queries ?? []).flatMap(({ evidence }) =>
    typeof evidence === 'string' && squashed.includes(evidence.replace(/\s+/gu, ' '))
      ? [evidence]
      : [],
  );
};

/** The sha256 of each input a candidate set was generated for, named as the judge reports them. */
const INPUT_NAMES = {
  evidenceSha256: 'evidence',
  passageSha256: 'passage',
  specSha256: 'spec',
} as const;

const inputHashesOf = (run: EditRun, evidence: readonly string[]): InputHashes => ({
  evidenceSha256: sha256Hex(JSON.stringify(evidence)),
  passageSha256: sha256Hex(run.passage),
  specSha256: sha256Hex(run.spec.text),
});

// A pick equal to the passage changes nothing and is recorded as rejected.
const recordEdit = async (
  { fileSystem }: EditDependencies,
  run: EditRun,
  rows: readonly { readonly findings: readonly string[]; readonly label: string }[],
  chosen: { readonly label: string; readonly text: string } | undefined,
): Promise<void> => {
  const after = chosen?.text;
  const root = snapshotRootFor(run.agentsRoot);
  const beforeSha256 = await writeSnapshot(fileSystem, root, run.passage, sha256Hex);
  const afterSha256 =
    after === undefined ? null : await writeSnapshot(fileSystem, root, after, sha256Hex);
  await appendLedgerRow(
    fileSystem,
    nodePath.join(run.agentsRoot, 'evals', 'instruction-engine', 'ledger.jsonl'),
    'engine-edit',
    {
      afterSha256,
      beforeSha256,
      createdAt: new Date().toISOString(),
      document: nodePath.relative(run.agentsRoot, run.target),
      kind: 'edit',
      measurement: {
        candidates: rows.map((row) => ({ findings: row.findings.length, label: row.label })),
        channel: run.channel,
      },
      modelRevision: '',
      readerVersion: '',
      reason: chosen === undefined ? 'judged without a pick' : `picked ${chosen.label}`,
      runtimeBundleSha256: '',
      specSha256: run.spec.sha256,
      status: after === run.passage ? 'rejected' : 'recorded',
    },
    sha256Hex,
  );
};

/**
 * The text rendering of an edit result.
 *
 * The envelope also calls a renderer on the failure path, where the data is the error payload rather
 * than an edit result, so a result that is neither phase renders as the JSON payload instead of
 * reaching for fields it does not have.
 */
export const renderEdit = (data: EditData | PreparedData): string => {
  if (isPreparedData(data)) {
    return [
      `${data.path}: ${data.channel} channel prepared`,
      data.childPrompt,
      `answer file: ${data.answerPath}`,
      'next: after the child answers, run edit again with --candidates <answer file>.',
    ].join('\n');
  }
  if (!isEditData(data)) {
    return JSON.stringify(data, null, 2);
  }
  const lines = [`${data.path}: ${data.channel} channel, ${data.candidates.length} candidate(s)`];
  for (const candidate of data.candidates) {
    lines.push(
      `  ${candidate.selected ? '*' : ' '} ${candidate.label}: ${candidate.findings.length} finding(s)`,
    );
    for (const finding of candidate.findings) {
      lines.push(`      ${finding}`);
    }
    if (candidate.findings.length === 0) {
      lines.push('      clears every guard');
    }
  }
  const survivors = data.candidates.filter((candidate) => candidate.findings.length === 0);
  lines.push(
    survivors.length === 0
      ? 'no candidate cleared the guards; the passage needs a template repair, not a candidate pick'
      : `${survivors.length} candidate(s) cleared the guards: ${survivors
          .map((candidate) => candidate.label)
          .join(', ')}`,
  );
  return lines.join('\n');
};

const resolvePath = (agentsRoot: string | undefined, target: string): string =>
  nodePath.isAbsolute(target) ? target : nodePath.join(agentsRoot ?? process.cwd(), target);

const sidecarPathOf = (answer: string): string => `${answer}.inputs.json`;

/** Phase one: write the child bundle and hand back the prompt the agent passes to the child. */
const prepareRun = async (dependencies: EditDependencies, run: EditRun): Promise<PreparedData> => {
  const evidence = await probeEvidenceFor(dependencies, run);
  const prompt = boundaryPromptFor(run.input, run.channel, run.passage, run.spec.text, run.target);
  const bundle = await dependencies.bundleFor(
    evidence.length === 0
      ? prompt
      : {
          ...prompt,
          context: `${prompt.context}\nKeep these sentences verbatim, each exactly once:\n${evidence
            .map((sentence) => `- ${sentence}`)
            .join('\n')}`,
        },
  );
  await dependencies.fileSystem.writeFile(
    sidecarPathOf(bundle.answerPath),
    `${JSON.stringify(inputHashesOf(run, evidence))}\n`,
    'utf8',
  );
  return {
    answerPath: bundle.answerPath,
    bundlePath: bundle.bundlePath,
    channel: run.channel,
    childPrompt: boundaryChildPrompt(bundle),
    path: run.target,
  };
};

/** The hashes the prepare phase stored beside the answer, or undefined when absent or unreadable. */
const storedHashesOf = async (
  { fileSystem }: EditDependencies,
  sidecar: string,
): Promise<Partial<InputHashes> | undefined> => {
  if (!(await fileSystem.exists(sidecar))) {
    return undefined;
  }
  try {
    return JSON.parse(await fileSystem.readFile(sidecar, 'utf8')) as Partial<InputHashes>;
  } catch {
    return undefined;
  }
};

/** Rejects an answer whose inputs differ from the ones the prepare phase bound it to. */
const requireBoundInputs = async (
  dependencies: EditDependencies,
  run: EditRun,
  answer: string,
  evidence: readonly string[],
): Promise<void> => {
  const sidecar = sidecarPathOf(answer);
  const stored = await storedHashesOf(dependencies, sidecar);
  if (!stored) {
    throw new CliError(
      `The candidates in ${answer} have no readable inputs file at ${sidecar}; run edit again without --candidates.`,
      1,
    );
  }
  const current = inputHashesOf(run, evidence);
  const changed = (Object.keys(INPUT_NAMES) as (keyof InputHashes)[])
    .filter((key) => stored[key] !== current[key])
    .map((key) => INPUT_NAMES[key]);
  if (changed.length > 0) {
    throw new CliError(
      `The candidates in ${answer} were generated for other inputs (${changed.join(', ')} changed since edit prepared them); run edit again without --candidates.`,
      1,
    );
  }
};

/** Phase two: judge every candidate with the channel guards and record one ledger row. */
const judgeRun = async (
  dependencies: EditDependencies,
  run: EditRun,
  answer: string,
): Promise<EditData> => {
  const { channel, input, passage } = run;
  const probeEvidence = await probeEvidenceFor(dependencies, run);
  await requireBoundInputs(dependencies, run, answer, probeEvidence);
  const candidates = await candidatesFrom(dependencies, answer, channel);
  const evidencePath = input.values.evidence;
  const evidence =
    typeof evidencePath === 'string'
      ? await dependencies.fileSystem.readFile(evidencePath, 'utf8')
      : undefined;
  const picked = input.values.pick;
  const rows = guardRowsFor(channel, passage, candidates, evidence, picked, probeEvidence);
  if (picked !== undefined && !rows.some((row) => row.selected)) {
    throw new UsageError(`--pick ${String(picked)} is not one of ${CANDIDATE_LABELS.join(', ')}.`);
  }
  const chosen = rows.find((row) => row.selected);
  await recordEdit(dependencies, run, rows, chosen);
  return { candidates: rows, channel, path: run.target };
};

export const editBody = (dependencies: EditDependencies): CommandBody<EditData | PreparedData> => ({
  arity: [1, 1],
  options: {
    candidates: {
      description: 'The answer file a child wrote; its presence selects the judge phase.',
      type: 'string',
      value: 'path',
    },
    channel: {
      description: 'The channel to run over the passage.',
      type: 'string',
      value: 'compress|matrix|deslop',
    },
    context: {
      description:
        'The surrounding document context the in-session agent supplies with the passage.',
      type: 'string',
      value: 'text',
    },
    evidence: {
      description: 'The evidence document a matrix candidate is measured against.',
      type: 'string',
      value: 'path',
    },
    pick: {
      description: 'The label of the candidate the caller picked.',
      type: 'string',
      value: 'label',
    },
  },
  positionals: '<document-path>',
  renderText: renderEdit,
  run: async (input) => {
    const channel = channelOf(input);
    const agentsRoot = input.agentsRoot ?? dependencies.agentsRoot;
    const target = resolvePath(agentsRoot, input.positionals[0] ?? '');
    const run: EditRun = {
      agentsRoot,
      channel,
      input,
      passage: await dependencies.fileSystem.readFile(target, 'utf8'),
      spec: await readChannelSpec(dependencies.fileSystem, agentsRoot, channel),
      target,
    };
    const answer = input.values.candidates;
    if (
      typeof answer !== 'string'
      && (input.values.pick !== undefined || input.values.evidence !== undefined)
    ) {
      throw new UsageError('--pick and --evidence need --candidates.');
    }
    return typeof answer === 'string'
      ? judgeRun(dependencies, run, answer)
      : prepareRun(dependencies, run);
  },
  summary:
    'Prepare a channel prompt for a child, or judge the child answer with --candidates and the channel guards.',
});
