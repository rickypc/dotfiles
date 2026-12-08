/**
 * The `edit` verb: run one channel over a passage and return its labeled candidate set.
 *
 * The channel owns the rewrite strategy through its template asset; the engine owns the boundary. The
 * verb builds the prompt from the template and the passage, hands it to the injected boundary, parses
 * the labeled set, and runs every channel guard over every candidate. It never rewrites a passage
 * itself, never picks a winner, and never writes a file: the caller picks one candidate and the guard
 * verdicts come attached.
 *
 * The boundary is the in-session model of the executing session, or a child that session spawns. The
 * verb hands the boundary a prompt it built from the channel template and the passage; the boundary
 * returns the labeled candidate set; the verb parses it, runs every guard, and returns the set with
 * the verdicts attached. It never rewrites a passage itself and never picks a winner. No endpoint,
 * credential, model identifier, or vendor literal is configured, read, or embedded here.
 */

import * as nodePath from 'node:path';
import type { CommandBody, ParsedInput } from '../../utils/cli/declaration.js';
import { CliError, errorMessage } from '../../utils/cli/errors.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import type { FileSystem } from '../../utils/filesystem.js';
import {
  CANDIDATE_LABELS,
  candidatePromptFor,
  candidateResponseContract,
  type ParsedCandidate,
  parseCandidateSet,
  renderCandidatePrompt,
} from '../../utils/quality-engine/channels/candidates.js';
import { runChannelGuards } from '../../utils/quality-engine/channels/guards.js';
import type { ChannelId } from '../../utils/quality-engine/channels/spec-loader.js';
import { isChannelId, readChannelSpec } from '../../utils/quality-engine/channels/spec-loader.js';
import type { BoundaryAnswer, BoundaryPrompt } from './boundary.js';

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
  readonly boundary: BoundaryAnswer;
  readonly fileSystem: FileSystem;
  /**
   * The evidence document a candidate is measured against. When it is absent the channel guards that
   * need it escalate instead of guessing, which is the honest answer for a matrix channel run without
   * one; the caller reads the escalation and supplies the evidence.
   */
  readonly source?: string;
}

export type { BoundaryAnswer };

/**
 * The labeled set the boundary returned.
 *
 * The rendered prompt travels with a boundary failure so the caller can hand the same prompt to a
 * fresh boundary without rebuilding it.
 */
const answerFor = async (
  dependencies: EditDependencies,
  channel: ChannelId,
  prompt: BoundaryPrompt,
  passage: string,
  spec: string,
  report: (message: string) => void,
): Promise<string> => {
  try {
    return await dependencies.boundary(prompt, report);
  } catch (error) {
    throw new CliError(`The ${channel} channel boundary failed: ${errorMessage(error)}`, 1, {
      prompt: renderCandidatePrompt(candidatePromptFor(channel, passage, spec)),
    });
  }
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
 * The surrounding document context handed to the boundary with the passage.
 *
 * The in-session agent supplies the context, so `--context` is the caller's own text. When the
 * caller supplies none, the engine states the facts it already holds - the document it read, the
 * channel it is running, and whether an evidence document was named - and never invents prose the
 * caller did not give it.
 */
const contextOf = (
  input: ParsedInput,
  target: string,
  channel: string,
  source: string | undefined,
): string => {
  const given = input.values.context;
  if (typeof given === 'string' && given.trim() !== '') {
    return given;
  }
  return [
    `document: ${target}`,
    `channel: ${channel}`,
    `evidence document: ${source ?? 'none supplied'}`,
  ].join('\n');
};

/** The prompt the boundary receives: the template, the passage, the context, and the reply shape. */
const boundaryPromptFor = (
  input: ParsedInput,
  channel: ChannelId,
  passage: string,
  spec: string,
  source: string | undefined,
  target: string,
): BoundaryPrompt => {
  const candidate = candidatePromptFor(channel, passage, spec);
  return {
    context: contextOf(input, target, channel, source),
    passage: candidate.passage,
    responseContract: candidateResponseContract(CANDIDATE_LABELS),
    spec: candidate.spec,
  };
};

/** Every candidate with its guard verdicts, and the one the caller picked flagged. */
const guardRowsFor = (
  channel: ChannelId,
  candidates: readonly ParsedCandidate[],
  source: string | undefined,
  picked: unknown,
): readonly CandidateRow[] =>
  candidates.map((candidate) => {
    const run = runChannelGuards(channel, candidate.text, {
      mustSurvivePhrases: [],
      protectedSpans: [],
      ...(source === undefined ? {} : { source }),
    });
    return {
      findings: [...run.problems, ...run.undecided.map((entry) => `${entry.id}: ${entry.reason}`)],
      label: candidate.label,
      selected: picked === candidate.label,
      text: candidate.text,
    };
  });

/** Whether a value is a candidate set this verb produced, rather than an error payload. */
const isEditData = (data: unknown): data is EditData =>
  typeof data === 'object'
  && data !== null
  && Array.isArray((data as { candidates?: unknown }).candidates)
  && typeof (data as { channel?: unknown }).channel === 'string'
  && typeof (data as { path?: unknown }).path === 'string';

/**
 * The text rendering of an edit result.
 *
 * The envelope also calls a renderer on the failure path, where the data is the error payload rather
 * than an edit result, so a result that is not a candidate set renders as the JSON payload instead of
 * reaching for fields it does not have.
 */
export const renderEdit = (data: EditData): string => {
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

export const editBody = (dependencies: EditDependencies): CommandBody<EditData> => ({
  arity: [1, 1],
  options: {
    candidate: {
      description: 'The label of the candidate the caller picked.',
      type: 'string',
      value: 'label',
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
  },
  positionals: '<document-path>',
  renderText: renderEdit,
  run: async (input, context) => {
    const channel = channelOf(input);
    const agentsRoot = input.agentsRoot ?? dependencies.agentsRoot;
    const target = resolvePath(agentsRoot, input.positionals[0] ?? '');
    const passage = await dependencies.fileSystem.readFile(target, 'utf8');
    const spec = await readChannelSpec(dependencies.fileSystem, agentsRoot, channel);
    const prompt = boundaryPromptFor(
      input,
      channel,
      passage,
      spec.text,
      dependencies.source,
      target,
    );
    const raw = await answerFor(
      dependencies,
      channel,
      prompt,
      passage,
      spec.text,
      context.writeError,
    );
    const parsed = parseCandidateSet(raw);
    if (parsed.status !== 'parsed') {
      throw new CliError(
        `The ${channel} channel returned a candidate set that is not three distinct labeled candidates: ${parsed.problem}`,
        1,
        parsed,
      );
    }
    const picked = input.values.candidate;
    const rows = guardRowsFor(channel, parsed.candidates, dependencies.source, picked);
    if (picked !== undefined && !rows.some((row) => row.selected)) {
      throw new UsageError(
        `--candidate ${String(picked)} is not one of ${CANDIDATE_LABELS.join(', ')}.`,
      );
    }
    return { candidates: rows, channel, path: target };
  },
  summary:
    'Run one channel over a passage and return its labeled candidate set with guard verdicts.',
});
