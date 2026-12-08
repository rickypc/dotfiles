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
import { DOCUMENT_LINE_LIMIT, DOCUMENT_TOKEN_LIMIT } from '../../utils/quality-engine/budgets.js';
import {
  backtickedSpansOf,
  type GuardContext,
  lostNumbersOf,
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

/**
 * The channel whose guards each lane runs: one vocabulary for the lanes and the three channel
 * templates. The notice lane reads prose cues and hidden characters, so it has no channel.
 */
export const LANE_CHANNELS = {
  condense: 'compress',
  deslop: 'deslop',
  guard: 'matrix',
} as const;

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
  protectedSpans: context.protectedSpans ?? backtickedSpansOf(text),
  ...(context.source === undefined ? {} : { source: context.source }),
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

/**
 * The reflow of a document. Band mode is the default because band mode is what every receipted
 * document is measured against; `reflowText` normalizes the frontmatter itself, so a caller never
 * splits the block.
 */
export const reflowDocument = (text: string, band = true): string => {
  const options = band ? BAND_OPTIONS : { band: false, width: INSTRUCTION_LINE_WIDTH };
  return reflowText(text, options).output;
};

/**
 * The condense lane: shrink the text to the band and report what it cost. A supplied rewrite is the
 * text under judgment, so its reflow is guarded with the original text as the source.
 */
export const condenseLane = (text: string, context: LaneContext = {}): LaneOutcome => {
  const candidate = reflowDocument(context.candidate ?? text);
  const after = staticMetricsOf(candidate);
  const run = collected(
    runChannelGuards(LANE_CHANNELS.condense, candidate, {
      ...guardContextOf(text, context),
      modalLosses: modalLossesOf(text, candidate),
      numbers: context.numbers ?? lostNumbersOf(text, candidate),
      source: context.source ?? text,
    }),
  );
  // Reflow never removes a word, so a reduction finding is meaningful only against a supplied rewrite.
  const findings = run.findings
    .filter(
      (problem) => context.candidate !== undefined || !problem.startsWith('No word reduction'),
    )
    .map((problem) => `compress: ${problem}`);
  if (after.estimatedTokens > DOCUMENT_TOKEN_LIMIT) {
    findings.push(
      `token-budget: ${after.estimatedTokens} estimated tokens exceeds the ${DOCUMENT_TOKEN_LIMIT} budget.`,
    );
  }
  return { candidate, escalations: run.escalations, findings, id: 'condense' };
};

/** The guard lane: the deterministic structural gate no repair may regress. */
export const guardLane = (text: string, context: LaneContext = {}): LaneOutcome => {
  const findings: string[] = [];
  const lines = lineCountOf(text);
  if (lines > DOCUMENT_LINE_LIMIT) {
    findings.push(`line-limit: ${lines} lines exceeds the ${DOCUMENT_LINE_LIMIT} line budget.`);
  }
  findings.push(...hiddenFindings(text));
  const rewritten = context.candidate ?? reflowDocument(text);
  for (const invariant of verifyInvariants(text, rewritten)) {
    findings.push(`reflow-invariant: ${invariant}`);
  }
  if (!carriesMatrix(text)) {
    return { candidate: text, escalations: [], findings, id: 'guard' };
  }
  const run = collected(runChannelGuards(LANE_CHANNELS.guard, text, guardContextOf(text, context)));
  return {
    candidate: text,
    escalations: run.escalations,
    // A judgment word is a claim in a comparison matrix; it is a finding only against evidence.
    findings: [
      ...findings,
      ...run.findings.filter(
        (problem) => context.source !== undefined || !problem.startsWith('Judgment word'),
      ),
    ],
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
    runChannelGuards(LANE_CHANNELS.deslop, candidate, {
      ...guardContextOf(text, context),
      protectedSpans: context.protectedSpans ?? backtickedSpansOf(text),
      source: unwrapForVoiceCheck(context.source ?? text),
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
