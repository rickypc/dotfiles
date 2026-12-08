export interface ChannelGuard {
  readonly check: (candidate: string, context: GuardContext) => GuardVerdict;
  readonly id: string;
}

export interface GuardContext {
  /** The reflow band width a candidate's lines must stay inside. */
  readonly lineLimit?: number;
  /** Modal obligations the candidate must keep, measured before the rewrite. */
  readonly modalLosses?: readonly string[];
  /** Phrases the caller marks must-survive, quoted back unchanged. */
  readonly mustSurvivePhrases: readonly string[];
  /** Numbers the source carried that the candidate must keep. */
  readonly numbers?: readonly string[];
  /** Spans a candidate must never alter: backticked text and quoted names. */
  readonly protectedSpans: readonly string[];
  /** The source passage or evidence document a candidate is measured against. */
  readonly source?: string;
}

/** The registry a run reads. Injectable so a channel set can name an unknown guard. */
export type GuardRegistry = Readonly<Record<string, ChannelGuard | undefined>>;

export interface GuardRun {
  readonly problems: readonly string[];
  readonly undecided: readonly { readonly id: string; readonly reason: string }[];
}

/**
 * The deterministic channel guards.
 *
 * Every guard reads one candidate's text and nothing else; it never edits, never calls the reader,
 * and never invents a fact. A guard returns either the problems it found or a single `undecided`
 * verdict, because a guard that cannot decide must escalate rather than guess. The guards run before
 * any GPU work, which is what removes the judge loops from the channel flows.
 */

export type GuardVerdict =
  | { readonly problems: readonly string[]; readonly status: 'decided' }
  | { readonly reason: string; readonly status: 'undecided' };

const decided = (problems: readonly string[]): GuardVerdict => ({ problems, status: 'decided' });

const ok: GuardVerdict = { problems: [], status: 'decided' };

/** Extracts every inline backticked span from a text, skipping a ``` fenced block. */
export const backtickedSpansOf = (text: string): readonly string[] => {
  const spans: string[] = [];
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/u.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) {
      continue;
    }
    spans.push(...[...line.matchAll(/`([^`]+)`/gu)].map((match) => match[1] ?? ''));
  }
  return spans;
};

/** Whether a match at one offset sits inside a backticked span. */
const isBackticked = (text: string, index: number): boolean => {
  const before = text.slice(0, index);
  const fences = [...before.matchAll(/`/gu)].length;
  return fences % 2 === 1;
};

/** A candidate may not break a protected span out of its backticks or change its characters. */
const protectedSpansGuard: ChannelGuard = {
  check: (candidate, context) => {
    const problems: string[] = [];
    for (const span of context.protectedSpans) {
      const pattern = new RegExp(
        `(?<![\\p{L}\\p{N}_])${escapeRegExp(span)}(?![\\p{L}\\p{N}_])`,
        'gu',
      );
      const fenced = new RegExp(`\`${escapeRegExp(span)}\``, 'gu');
      const wanted = [...(context.source ?? candidate).matchAll(fenced)].length;
      const kept = [...candidate.matchAll(fenced)].length;
      if (kept < wanted) {
        problems.push(
          `Protected span lost ${wanted - kept} of ${wanted} backticked occurrences: ${span}`,
        );
        continue;
      }
      const bare = [...candidate.matchAll(pattern)].filter(
        (match) => match.index !== undefined && !isBackticked(candidate, match.index),
      ).length;
      const sourceBare = [...(context.source ?? candidate).matchAll(pattern)].filter(
        (match) =>
          match.index !== undefined && !isBackticked(context.source ?? candidate, match.index),
      ).length;
      if (bare > sourceBare) {
        problems.push(`Protected span appears outside its backticks: ${span}`);
      }
    }
    return decided(problems);
  },
  id: 'protected-spans',
};
const squashed = (text: string): string => text.replace(/\s+/gu, ' ');

/** A candidate may not drop a phrase the caller marked must-survive. */
const mustSurviveGuard: ChannelGuard = {
  check: (candidate, context) => {
    const problems = context.mustSurvivePhrases
      .filter((phrase) => !squashed(candidate).includes(squashed(phrase)))
      .map((phrase) => `Must-survive phrase is missing: ${phrase}`);
    return decided(problems);
  },
  id: 'must-survive-phrases',
};

/** Every number in a text, in order, repeats included. */
export const numbersOf = (text: string): readonly string[] =>
  [...text.matchAll(/\d+(?:\.\d+)?/gu)].map((match) => match[0] ?? '');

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

const numberPreservationGuard: ChannelGuard = {
  check: (_candidate, context) =>
    decided((context.numbers ?? []).map((value) => `Number is lost: ${value}`)),
  id: 'number-preservation',
};

/** Every modal obligation in the source must still be present with the same force. */
export const modalForces = ['must', 'should', 'may'] as const;

export const modalLossesOf = (before: string, after: string): readonly string[] => {
  const problems: string[] = [];
  for (const modal of modalForces) {
    const wanted = [...before.matchAll(new RegExp(`\\b${modal}\\b`, 'giu'))].length;
    const present = [...after.matchAll(new RegExp(`\\b${modal}\\b`, 'giu'))].length;
    if (present < wanted) {
      problems.push(`Modal ${modal} lost ${wanted - present} of ${wanted} occurrences.`);
    }
  }
  return problems;
};

const modalPreservationGuard: ChannelGuard = {
  check: (_candidate, context) =>
    decided((context.modalLosses ?? []).map((problem) => `Modal force changed: ${problem}`)),
  id: 'modal-preservation',
};

/** A compressed candidate must actually be shorter than its source. */
const wordReductionGuard: ChannelGuard = {
  check: (candidate, context) => {
    const sourceWords = wordCountOf(context.source ?? '');
    const candidateWords = wordCountOf(candidate);
    if (context.source === undefined || sourceWords === 0) {
      return {
        reason: 'Word reduction needs the source passage to compare against.',
        status: 'undecided',
      };
    }
    return candidateWords < sourceWords
      ? ok
      : decided([
          `No word reduction: ${candidateWords} words against ${sourceWords} in the source.`,
        ]);
  },
  id: 'word-reduction',
};

/** The smallest word saving a compression must reach, as a share of the source words. */
export const MIN_WORD_REDUCTION = 0.1;

/** A compression that trims a few words is a weak result, not a compression. */
const reductionDepthGuard: ChannelGuard = {
  check: (candidate, context) => {
    const sourceWords = wordCountOf(context.source ?? '');
    const saved = sourceWords - wordCountOf(candidate);
    if (context.source === undefined || sourceWords === 0 || saved <= 0) {
      return ok;
    }
    return saved / sourceWords >= MIN_WORD_REDUCTION
      ? ok
      : decided([
          `Weak reduction: ${saved} of ${sourceWords} words saved; at least ${MIN_WORD_REDUCTION * 100} percent is required.`,
        ]);
  },
  id: 'reduction-depth',
};

/** Every prose line must stay inside the reflow band after the rewrite. */
const reflowWidthGuard: ChannelGuard = {
  check: (candidate, context) => {
    const limit = context.lineLimit ?? 100;
    const wide = proseLinesOf(candidate)
      .filter((line) => !line.trim().startsWith('|'))
      .filter((line) => [...line.replace(/`[^`]+`/gu, '`')].length > limit)
      .map((line) => `Line exceeds ${limit} characters: ${line.slice(0, 60)}`);
    return decided(wide);
  },
  id: 'reflow-width',
};
/** The banned-filler list a deslop candidate must clear. */
export const deslopBannedPhrases: readonly string[] = [
  'it is important to note that',
  'it is worth noting that',
  'it should be noted that',
  "in today's fast-paced world",
  'in the ever-evolving landscape',
  'seamlessly',
  'robustly',
  'utilize',
  'delve into',
  'unlock the power of',
  'game-changer',
  'cutting-edge',
  'rest assured',
  'look no further',
  'the possibilities are endless',
  'furthermore',
  'moreover',
  'additionally',
  'comprehensive',
  'holistic',
  'streamlined',
];

export const bannedFillerIn = (candidate: string): readonly string[] => {
  const lowered = candidate.toLowerCase();
  return deslopBannedPhrases.filter((phrase) => lowered.includes(phrase));
};

const bannedFillerGuard: ChannelGuard = {
  check: (candidate, context) =>
    decided(
      bannedFillerIn(candidate).map((phrase) => {
        const protectedSpan = context.protectedSpans.some((span) =>
          span.toLowerCase().includes(phrase),
        );
        return protectedSpan
          ? `Banned filler is retained because it is protected: ${phrase}`
          : `Banned filler is present: ${phrase}`;
      }),
    ),
  id: 'banned-filler',
};

const deslopWordBoundGuard: ChannelGuard = {
  check: (candidate, context) => {
    const sourceWords = wordCountOf(context.source ?? '');
    const candidateWords = wordCountOf(candidate);
    if (context.source === undefined || sourceWords === 0) {
      return { reason: 'The deslop word bound needs the source passage.', status: 'undecided' };
    }
    const growth = candidateWords - sourceWords;
    return growth <= Math.ceil(sourceWords * 0.05)
      ? ok
      : decided([
          `The candidate grew by ${growth} words against a 5 percent bound on ${sourceWords}.`,
        ]);
  },
  id: 'deslop-word-bound',
};

const matrixHeaderGuard: ChannelGuard = {
  check: (candidate, _context) => {
    const rows = linesOutsideFences(candidate.split('\n'))
      .map((line) => line.trim())
      .filter((line) => line.startsWith('|'));
    if (rows.length < 2) {
      return decided(['A matrix needs a header row and at least one data row.']);
    }
    const header = cellsOf(rows[0] ?? '');
    const separator = cellsOf(rows[1] ?? '');
    if (header.length < 2) {
      return decided(['A matrix header needs an Option column and at least one axis column.']);
    }
    if (!separator.every((cell) => /^:?-+:?$/u.test(cell))) {
      return decided(['The matrix separator row must be dashes under every column.']);
    }
    return decided([]);
  },
  id: 'matrix-header',
};

/** A matrix cell may not carry a comparative or judgment claim. */
export const matrixJudgmentWords: readonly string[] = [
  'best',
  'worst',
  'better',
  'worse',
  'should',
  'recommended',
  'prefer',
  'superior',
  'inferior',
];

export const judgmentWordsIn = (candidate: string): readonly string[] => {
  const lowered = candidate.toLowerCase();
  return matrixJudgmentWords.filter((word) => new RegExp(`\\b${word}\\b`, 'u').test(lowered));
};

const matrixJudgmentGuard: ChannelGuard = {
  check: (candidate, context) =>
    decided(
      judgmentWordsIn(candidate).map((word) => {
        const protectedSpan = context.protectedSpans.some((span) =>
          span.toLowerCase().includes(word),
        );
        return protectedSpan
          ? `Judgment word is retained because it is protected: ${word}`
          : `Judgment word is present: ${word}`;
      }),
    ),
  id: 'matrix-judgment',
};

/** A matrix cell may not state more than its source supports. */
const matrixTraceabilityGuard: ChannelGuard = {
  check: (candidate, context) => {
    if (context.source === undefined) {
      return { reason: 'Cell traceability needs the evidence document.', status: 'undecided' };
    }
    const source = context.source;
    const rows = matrixDataRowsOf(candidate);
    const problems = rows.flatMap((row) =>
      cellsOf(row)
        .slice(1, -1)
        .filter((cell) => cell !== '' && cell.toLowerCase() !== 'not stated')
        .filter((cell) => !source.includes(cell))
        .map((cell) => `Cell states text the evidence document does not contain: ${cell}`),
    );
    return decided(problems);
  },
  id: 'matrix-cell-traceability',
};

/** Every data row must fill every column. */
const matrixCompletenessGuard: ChannelGuard = {
  check: (candidate, _context) => {
    const problems = tableBlocksOf(candidate).flatMap((rows) => {
      const width = cellsOf(rows[0] ?? '').length;
      return rows
        .map((row, index) => ({ cells: cellsOf(row), index }))
        .filter(({ cells }) => cells.length !== width)
        .map(
          ({ index, cells }) => `Row ${index} has ${cells.length} cells against ${width} columns.`,
        );
    });
    return decided(problems);
  },
  id: 'matrix-column-completeness',
};

export const COMPRESS_GUARDS: readonly string[] = [
  'protected-spans',
  'must-survive-phrases',
  'number-preservation',
  'modal-preservation',
  'word-reduction',
  'reduction-depth',
  'reflow-width',
];

export const DESLOP_GUARDS: readonly string[] = [
  'banned-filler',
  'number-preservation',
  'deslop-word-bound',
  'protected-spans',
];

export const MATRIX_GUARDS: readonly string[] = [
  'matrix-header',
  'matrix-column-completeness',
  'matrix-cell-traceability',
  'matrix-judgment',
];

export const GUARD_REGISTRY: Readonly<Record<string, ChannelGuard>> = {
  'banned-filler': bannedFillerGuard,
  'deslop-word-bound': deslopWordBoundGuard,
  'matrix-cell-traceability': matrixTraceabilityGuard,
  'matrix-column-completeness': matrixCompletenessGuard,
  'matrix-header': matrixHeaderGuard,
  'matrix-judgment': matrixJudgmentGuard,
  'modal-preservation': modalPreservationGuard,
  'must-survive-phrases': mustSurviveGuard,
  'number-preservation': numberPreservationGuard,
  'protected-spans': protectedSpansGuard,
  'reduction-depth': reductionDepthGuard,
  'reflow-width': reflowWidthGuard,
  'word-reduction': wordReductionGuard,
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** A fence line: the character and length of its run, and the text after the run. */
const fenceOf = (
  line: string,
): { readonly char: string; readonly length: number; readonly rest: string } | undefined => {
  const run = /^\s*(`{3,}|~{3,})(.*)$/u.exec(line);
  return run === null
    ? undefined
    : { char: run[1]?.[0] ?? '', length: run[1]?.length ?? 0, rest: run[2] ?? '' };
};

export const guardIdsFor = (channel: string): readonly string[] => {
  if (channel === 'compress') {
    return COMPRESS_GUARDS;
  }
  if (channel === 'deslop') {
    return DESLOP_GUARDS;
  }
  return MATRIX_GUARDS;
};

/**
 * The lines outside a fenced block: a fenced line is code and no guard reads it. A fence opens on a
 * run of three or more backticks or tildes and closes on a run of the same character at least as
 * long with nothing after it, so a shorter or different run inside the block stays code.
 */
const linesOutsideFences = (lines: readonly string[]): readonly string[] => {
  let open: { readonly char: string; readonly length: number } | undefined;
  return lines.filter((line) => {
    const fence = fenceOf(line);
    if (open === undefined) {
      open = fence;
      return fence === undefined;
    }
    const closes =
      fence?.char === open.char && fence.length >= open.length && fence.rest.trim() === '';
    open = closes ? undefined : open;
    return false;
  });
};

const proseLinesOf = (text: string): readonly string[] => {
  const frontmatter = /^---\n[\s\S]*?\n---(?:\n|$)/u.exec(text)?.[0].split('\n').length ?? 1;
  return linesOutsideFences(text.split('\n').slice(frontmatter - 1));
};

/** Runs a channel's guards in registry order and collects problems and escalations. */
export const runChannelGuards = (
  channel: string,
  candidate: string,
  context: GuardContext,
  registry: GuardRegistry = GUARD_REGISTRY,
): GuardRun => {
  const problems: string[] = [];
  const undecided: { readonly id: string; readonly reason: string }[] = [];
  for (const id of guardIdsFor(channel)) {
    const guard = id in registry ? registry[id] : undefined;
    if (guard === undefined) {
      undecided.push({ id, reason: `No guard is registered for ${id}.` });
      continue;
    }
    const verdict = guard.check(candidate, context);
    if (verdict.status === 'undecided') {
      undecided.push({ id, reason: verdict.reason });
      continue;
    }
    problems.push(...verdict.problems);
  }
  return { problems, undecided };
};

/** The code-span state after a backtick run: a run opens a span and only an equal run closes it. */
const spanAfter = (open: number, length: number): number => {
  if (open === 0) {
    return length;
  }
  return open === length ? 0 : open;
};

/** The cells of a table row; an escaped pipe or a pipe inside a code span is cell text. */
const cellsOf = (row: string): readonly string[] => {
  const body = row
    .trim()
    .replace(/^\|/u, '')
    .replace(/(?<!\\)\|$/u, '');
  const cells: string[] = [];
  let current = '';
  let code = 0;
  for (const [token] of body.matchAll(/\\\||`+|\||[^\\`|]+|\\/gu)) {
    if (token === '|' && code === 0) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    if (token.startsWith('`')) {
      code = spanAfter(code, token.length);
    }
    current += token === '\\|' ? '|' : token;
  }
  cells.push(current.trim());
  return cells;
};

/** Each run of consecutive table lines, so two tables in one document are judged apart. */
const tableBlocksOf = (text: string): readonly (readonly string[])[] => {
  const blocks: string[][] = [];
  let current: string[] = [];
  const lines = proseLinesOf(text).map((value) => value.trim());
  for (const line of lines) {
    if (line.startsWith('|')) {
      current.push(line);
      continue;
    }
    if (current.length > 0) {
      blocks.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    blocks.push(current);
  }
  return blocks;
};

/** Every data row of every table: the table lines after each header and separator. */
const matrixDataRowsOf = (candidate: string): readonly string[] =>
  tableBlocksOf(candidate).flatMap((rows) => rows.slice(2));

const wordCountOf = (text: string): number =>
  text.split(/\s+/u).filter((word) => word.trim() !== '').length;
