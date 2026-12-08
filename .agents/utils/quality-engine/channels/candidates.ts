/**
 * The channel candidate set: the prompt a rewrite channel sends and the labeled set it must get back.
 *
 * Three candidates are the point of the channel, so the contract has to make them three *different*
 * texts. A boundary that returns two identical candidates has not done the work: the parse refuses the
 * set and hands the caller one explicit next action rather than silently picking a duplicate. The
 * prompt therefore names three strategies that cannot collapse into each other for the same passage,
 * and the parser enforces what the prompt asks for.
 */

import type { ChannelId } from './spec-loader.js';

export interface CandidatePrompt {
  readonly channel: ChannelId;
  readonly passage: string;
  readonly spec: string;
}

export interface CandidateSetProblem {
  readonly expectedInput: string;
  readonly nextAction: string;
  readonly problem: string;
}

export type CandidateSetResult =
  | { readonly candidates: readonly ParsedCandidate[]; readonly status: 'parsed' }
  | ({ readonly status: 'unparseable' } & CandidateSetProblem);

export interface ParsedCandidate {
  readonly label: string;
  readonly text: string;
}

/** The labels every channel set declares, in the order the template lists them. */
export const CANDIDATE_LABELS: readonly string[] = ['A', 'B', 'C'];

/**
 * The prompt a channel sends to its boundary. The spec is the template asset verbatim, because the
 * template owns the banned list and the method; the engine only supplies the passage.
 */
export const candidatePromptFor = (
  channel: ChannelId,
  passage: string,
  spec: string,
): CandidatePrompt => ({ channel, passage, spec });

/**
 * The exact reply shape a boundary must return, named in the prompt so the child knows what to
 * write and the parser enforces what the prompt asked for. The distinctness rule is part of the
 * contract because a set with two identical candidates is refused and re-asked, not repaired.
 */
export const candidateResponseContract = (labels: readonly string[]): string =>
  [
    `Reply with exactly ${labels.length} labeled candidates, one block per label: ${labels.join(', ')}.`,
    'Each block starts with its label followed by a colon; the candidate text follows on that same',
    'line and continues on the following lines. The candidates must be different texts; a set with',
    'two identical candidates is refused and re-asked, not repaired in place.',
  ].join('\n');

const inlineTextOf = (line: string): string => /^([A-Z]):[ \t]*(.*)$/u.exec(line)?.[2] ?? '';

const labelOf = (line: string): string | undefined => /^([A-Z]):[ \t]*(.*)$/u.exec(line)?.[1];

/** The labeled blocks of a raw boundary reply, in first-appearance order. */
const blocksOf = (
  raw: string,
): readonly { readonly label: string; readonly lines: readonly string[] }[] => {
  const blocks: { label: string; lines: string[] }[] = [];
  let open: { label: string; lines: string[] } | undefined;
  for (const line of raw.split('\n')) {
    const label = labelOf(line);
    if (label === undefined) {
      // Prose before the first label is preamble and is dropped. Everything after the first label
      // belongs to that block, blank lines included, because a candidate keeps its paragraph break.
      if (open !== undefined) {
        open.lines.push(line);
      }
      continue;
    }
    open = { label, lines: [inlineTextOf(line)] };
    blocks.push(open);
  }
  return blocks;
};

/** The whitespace-insensitive comparison two candidates are duplicates under. */
const normalized = (text: string): string => text.trim().replace(/\s+/gu, ' ');

/** The first pair of candidates that carry the same text, which a distinct set must not contain. */
const duplicatePair = (
  candidates: readonly ParsedCandidate[],
): readonly [string, string] | undefined => {
  const texts = candidates.map((candidate) => normalized(candidate.text));
  for (let index = 0; index < texts.length; index += 1) {
    for (let other = index + 1; other < texts.length; other += 1) {
      if (texts[index] === texts[other]) {
        return [candidates[index]?.label ?? '', candidates[other]?.label ?? ''];
      }
    }
  }
  return undefined;
};

export const renderCandidatePrompt = (prompt: CandidatePrompt): string =>
  [prompt.spec.trimEnd(), '', '## Passage to rewrite', '', prompt.passage.trimEnd()].join('\n');

const unparseable = (problem: string, expectedInput: string, nextAction: string) => ({
  expectedInput,
  nextAction,
  problem,
  status: 'unparseable' as const,
});

const labelProblem = (
  seen: readonly string[],
  labels: readonly string[],
): CandidateSetResult | undefined => {
  const duplicate = seen.find((label, index) => seen.indexOf(label) !== index);
  if (duplicate !== undefined) {
    return unparseable(
      `Candidate label ${duplicate} appears more than once.`,
      `exactly ${labels.length} labeled candidates (${labels.join(', ')}) with three different texts`,
      're-ask the boundary with the same prompt and require one block per label',
    );
  }
  const unknown = seen.find((label) => !labels.includes(label));
  if (unknown !== undefined) {
    return unparseable(
      `Candidate label ${unknown} is not one of ${labels.join(', ')}.`,
      `exactly ${labels.length} labeled candidates (${labels.join(', ')}) with three different texts`,
      're-ask the boundary with the same prompt and require the declared labels only',
    );
  }
  const missing = labels.filter((label) => !seen.includes(label));
  if (missing.length > 0) {
    return unparseable(
      `The labeled set is missing ${missing.join(', ')}.`,
      `exactly ${labels.length} labeled candidates (${labels.join(', ')}) with three different texts`,
      're-ask the boundary with the same prompt and require every declared label',
    );
  }
  return undefined;
};

export const parseCandidateSet = (
  raw: string,
  labels: readonly string[] = CANDIDATE_LABELS,
): CandidateSetResult => {
  const expectedInput = `exactly ${labels.length} labeled candidates (${labels.join(', ')}) with three different texts`;
  const blocks = blocksOf(raw);
  const labelIssue = labelProblem(
    blocks.map((block) => block.label),
    labels,
  );
  if (labelIssue !== undefined) {
    return labelIssue;
  }
  const candidates = blocks.map((block) => ({
    label: block.label,
    text: block.lines.join('\n').trimEnd(),
  }));
  const empty = candidates.find((candidate) => candidate.text.trim() === '');
  if (empty !== undefined) {
    return unparseable(
      `Candidate ${empty.label} is empty.`,
      expectedInput,
      're-ask the boundary with the same prompt and require text under every label',
    );
  }
  const pair = duplicatePair(candidates);
  if (pair !== undefined) {
    return unparseable(
      `Candidates ${pair[0]} and ${pair[1]} are the same text, so the set is not three distinct candidates.`,
      expectedInput,
      're-ask the boundary with the same prompt and require three different texts under three labels',
    );
  }
  return { candidates, status: 'parsed' };
};
