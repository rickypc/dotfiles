/**
 * The loom lanes: every measurement dimension the engine can run over a document.
 *
 * A lane is pure. It reads a candidate text, returns the findings it found, and never edits a file,
 * never spawns a process, and never calls a model. That is the whole contract: the lanes that need
 * the model runtime are declared separately and are the only code paths that may touch the GPU.
 *
 * A lane reports two kinds of result and they are not the same thing. A `finding` is a problem the
 * lane decided: a number lost, a filler phrase present, a line over the band. An `escalation` is a
 * guard that could not decide because the caller did not hand it the passage to measure against.
 * An escalation never fails a document; it tells the caller what evidence the lane still needs.
 */

import { scanText } from '../../utils/prose-cues.js';
import {
  type GuardContext,
  modalLossesOf,
  runChannelGuards,
} from '../../utils/quality-engine/channels/guards.js';
import {
  INSTRUCTION_LINE_WIDTH,
  staticMetricsOf,
} from '../../utils/quality-engine/static-metrics.js';
import { BAND_OPTIONS } from '../../utils/reflow/band.js';
import { reflowText, verifyInvariants } from '../../utils/reflow/file.js';
import { sanitizeFindings } from '../../utils/sanitize/index.js';

/** The document line budget every instruction document must stay inside. */
export const LINE_LIMIT = 1000;

/** The estimated-token budget every instruction document must stay inside. */
export const TOKEN_LIMIT = 5000;

export interface LaneContext {
  /** A rewritten text the guard re-measures; without it the guard measures its own reflow. */
  readonly candidate?: string;
  readonly lineLimit?: number;
  readonly mustSurvivePhrases?: readonly string[];
  readonly numbers?: readonly string[];
  readonly protectedSpans?: readonly string[];
  readonly source?: string;
}

export interface LaneOutcome {
  readonly candidate: string;
  readonly escalations: readonly string[];
  readonly findings: readonly string[];
  readonly id: string;
}

const NUMBER_PATTERN = /\d+(?:\.\d+)?/gu;

/** Whether a document carries a matrix table the matrix guards can judge. */
const carriesMatrix = (text: string): boolean =>
  text.split('\n').some((line) => line.trim().startsWith('|'));

const collected = (run: {
  readonly problems: readonly string[];
  readonly undecided: readonly { readonly id: string; readonly reason: string }[];
}) => ({
  escalations: run.undecided.map((entry) => `${entry.id}: ${entry.reason}`),
  findings: [...run.problems],
});

const hiddenFindings = (text: string): readonly string[] =>
  sanitizeFindings(text).map(
    (finding) =>
      `hidden-character: line ${finding.line} column ${finding.column} ${finding.codePoint}.`,
  );

const lineCountOf = (text: string): number => text.split('\n').length;

/** The notice lane: the prose cues and hidden characters a document carries. */
export const noticeLane = (text: string): LaneOutcome => ({
  candidate: text,
  escalations: [],
  findings: [
    ...hiddenFindings(text),
    ...scanText(text).matches.map((match) => `${match.markers.join(', ')}: line ${match.line}.`),
  ],
  id: 'notice',
});

export const numbersOf = (text: string): readonly string[] =>
  [...text.matchAll(NUMBER_PATTERN)].map((match) => match[0] ?? '');

/** The numbers the source carried that the candidate dropped, as a multiset difference. */
export const lostNumbersOf = (before: string, after: string): readonly string[] => {
  const kept = new Map<string, number>();
  for (const value of numbersOf(after)) {
    kept.set(value, (kept.get(value) ?? 0) + 1);
  }
  const lost: string[] = [];
  for (const value of numbersOf(before)) {
    const remaining = kept.get(value) ?? 0;
    if (remaining > 0) {
      kept.set(value, remaining - 1);
      continue;
    }
    lost.push(value);
  }
  return lost;
};

export const protectedSpansOf = (text: string): readonly string[] =>
  [...text.matchAll(/`([^`]+)`/gu)].map((match) => match[1] ?? '');

/**
 * The guard context a lane hands to the channel guards.
 *
 * `source` is never defaulted: a guard that needs the passage a candidate was measured against
 * escalates when the caller did not supply it, and that escalation is the honest answer. The deslop
 * lane supplies the document itself as its own source because a voice check compares the candidate
 * against the text it came from; the guard lane supplies only an explicitly named evidence
 * document, so a matrix measured without one escalates instead of guessing.
 */
const guardContextOf = (text: string, context: LaneContext): GuardContext => ({
  ...(context.lineLimit === undefined ? {} : { lineLimit: context.lineLimit }),
  mustSurvivePhrases: context.mustSurvivePhrases ?? [],
  ...(context.numbers === undefined ? {} : { numbers: context.numbers }),
  protectedSpans: context.protectedSpans ?? protectedSpansOf(text),
  ...(context.source === undefined ? {} : { source: context.source }),
});

/**
 * The reflow of a document. Band mode is the default because band mode is what every receipted
 * document is measured against; `reflowText` normalizes the frontmatter itself, so a caller never
 * splits the block.
 */
export const reflowDocument = (text: string, band = true): string => {
  const options = band ? BAND_OPTIONS : { band: false, width: INSTRUCTION_LINE_WIDTH };
  return reflowText(text, options).output;
};

/** The condense lane: shrink the text to the band and report what it cost. */
export const condenseLane = (text: string, context: LaneContext = {}): LaneOutcome => {
  const candidate = reflowDocument(text);
  const after = staticMetricsOf(candidate);
  const run = collected(
    runChannelGuards('compress', candidate, {
      ...guardContextOf(text, context),
      modalLosses: modalLossesOf(text, candidate),
      numbers: context.numbers ?? lostNumbersOf(text, candidate),
      source: context.source ?? text,
    }),
  );
  const findings = [...run.findings.map((problem) => `compress: ${problem}`)];
  if (after.estimatedTokens > TOKEN_LIMIT) {
    findings.push(
      `token-budget: ${after.estimatedTokens} estimated tokens exceeds the ${TOKEN_LIMIT} budget.`,
    );
  }
  return { candidate, escalations: run.escalations, findings, id: 'condense' };
};

/** The guard lane: the deterministic structural gate no repair may regress. */
export const guardLane = (text: string, context: LaneContext = {}): LaneOutcome => {
  const findings: string[] = [];
  const lines = lineCountOf(text);
  if (lines > LINE_LIMIT) {
    findings.push(`line-limit: ${lines} lines exceeds the ${LINE_LIMIT} line budget.`);
  }
  findings.push(...hiddenFindings(text));
  const rewritten = context.candidate ?? reflowDocument(text);
  for (const invariant of verifyInvariants(text, rewritten)) {
    findings.push(`reflow-invariant: ${invariant}`);
  }
  if (!carriesMatrix(text)) {
    return { candidate: text, escalations: [], findings, id: 'guard' };
  }
  const run = collected(runChannelGuards('matrix', text, guardContextOf(text, context)));
  return {
    candidate: text,
    escalations: run.escalations,
    findings: [...findings, ...run.findings],
    id: 'guard',
  };
};

/**
 * A wrapped line break splits a banned phrase across two lines, and the deslop guard reads the text
 * it is handed rather than the document's unwrapped prose. Pre-joining the candidate's lines before
 * the guard runs is what keeps a filler phrase a wrap moved into the next line visible. The join
 * replaces only the line boundaries, never a character, so the protected-spans check still reads the
 * spans it was handed.
 */
const unwrapForVoiceCheck = (text: string): string => text.replaceAll('\n', ' ');

/** The deslop lane: the voice gate that blocks filler a rewrite must not carry. */
export const deslopLane = (text: string, context: LaneContext = {}): LaneOutcome => {
  const candidate = unwrapForVoiceCheck(text);
  const run = collected(
    runChannelGuards('deslop', candidate, {
      ...guardContextOf(text, context),
      protectedSpans: context.protectedSpans ?? protectedSpansOf(text),
      source: context.source ?? text,
    }),
  );
  return { candidate: text, escalations: run.escalations, findings: run.findings, id: 'deslop' };
};

/** Every lane the engine can run, in the order a corpus run executes them. */
export const LANE_FUNCTIONS: Readonly<
  Record<string, (text: string, context?: LaneContext) => LaneOutcome>
> = {
  condense: condenseLane,
  deslop: deslopLane,
  guard: guardLane,
  notice: noticeLane,
};
