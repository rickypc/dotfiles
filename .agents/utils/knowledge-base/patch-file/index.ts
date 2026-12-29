/**
 * utils/knowledge-base/patch-file/index.ts - the deterministic block-edit engine.
 *
 * One edit is an exact `old` block that must become an exact `new` block. The engine locates the
 * old block in the current content, refuses the whole batch when any edit does not resolve
 * unambiguously, applies every edit, and returns one receipt per edit. Nothing here touches the
 * filesystem: the owning script reads, writes, and verifies the written file by reading it back.
 *
 * Three passes run in a fixed order, and the receipt names the pass that resolved each edit:
 *
 * 1. `exact` - literal substring match, overlapping occurrences counted.
 * 2. `line-normalized` - line-aligned match that ignores per-line trailing whitespace, which is
 *    the transcription drift a copied block almost always carries (CRLF endings, trailing spaces).
 * 3. `fuzzy` - bitap similarity through the injected matcher, accepted only at or above
 *    `FUZZY_MIN_SIMILARITY` and only when the runner-up is clearly worse
 *    (`FUZZY_MIN_MARGIN`), so a near-tie refuses instead of guessing a location.
 *
 * Ambiguity is a stop, never a guess: a block that occurs more than once without a 1-based
 * `occurrence` refuses the batch, and a zero-match block carries a hint naming where its first
 * line does appear.
 *
 * An empty `old` is the one insertion form: it resolves only at offset zero, and it is how a
 * request seeds a file that does not exist yet, so one engine creates a file and updates one. The
 * owning script treats a missing target as an empty document, so creation needs no second path.
 */

import { makeDiff, match } from '@sanity/diff-match-patch';
import { CliError } from '../../cli/errors.js';
import { UsageError } from '../../cli/usage-error.js';

/** One literal block edit: the block to find and the text that replaces it. */
export interface BlockEdit {
  readonly new: string;
  readonly occurrence?: number;
  readonly old: string;
}

/** What one resolved edit became: the bytes replaced and the receipt that proves where. */
export interface BlockEditOutcome {
  readonly content: string;
  readonly receipt: BlockEditReceipt;
}

/** Which pass resolved one edit. */
export type BlockEditPass = 'exact' | 'fuzzy' | 'line-normalized';

/** The machine-readable proof of one applied or planned edit. */
export interface BlockEditReceipt {
  readonly endLine: number;
  readonly newBytes: number;
  readonly occurrence: number;
  readonly occurrences: number;
  readonly oldBytes: number;
  readonly pass: BlockEditPass;
  readonly score: number;
  readonly startLine: number;
}

interface BlockResolution {
  readonly occurrences: number;
  readonly pass: BlockEditPass;
  readonly rank: number;
  readonly score: number;
  readonly span: BlockSpan;
}

/** A half-open byte range in the content an edit was resolved against. */
export interface BlockSpan {
  readonly end: number;
  readonly start: number;
}

/** The injected fuzzy boundaries, so tests never depend on the real matcher's cost or behavior. */
export interface FuzzyMatcher {
  readonly locateLine: (line: string, pattern: string) => number;
  readonly similarity: (left: string, right: string) => number;
}

interface FuzzyRegion {
  readonly end: number;
  readonly score: number;
  readonly start: number;
}

interface LineIndex {
  readonly lines: readonly string[];
  readonly starts: readonly number[];
}

/** The parsed request: one absolute file plus one or more ordered block edits. */
export interface PatchFileRequest {
  readonly edits: readonly BlockEdit[];
  readonly file: string;
}

/** The lowest similarity a fuzzy pass may accept. */
export const FUZZY_MIN_SIMILARITY = 0.8;

/** How far ahead the best fuzzy region must finish before the runner-up. */
export const FUZZY_MIN_MARGIN = 0.05;

const REQUEST_KEYS = new Set(['edits', 'file']);
const EDIT_KEYS = new Set(['new', 'occurrence', 'old']);
const trailingWhitespace = /\s+$/u;

const byteLengthOf = (value: string): number => Buffer.byteLength(value, 'utf8');

/** Number of logical newline-terminated units; an empty file is one line. */
export const countLines = (content: string): number => content.split('\n').length;

const editDistance = (left: string, right: string): number =>
  makeDiff(left, right, { checkLines: false, timeout: 0 }).reduce(
    (total, [operation, text]) => (operation === 0 ? total : total + text.length),
    0,
  );

/** The default fuzzy matcher over Google's diff-match-patch, pinned to deterministic options. */
export const diffMatchPatchMatcher = (): FuzzyMatcher => ({
  locateLine: (line, pattern) => match(line, pattern, 0),
  similarity: (left, right) => {
    const longest = Math.max(left.length, right.length);
    return longest === 0 ? 1 : 1 - editDistance(left, right) / longest;
  },
});

/** Every offset `old` starts at, overlapping occurrences included. */
export const exactOccurrences = (content: string, old: string): readonly number[] => {
  const occurrences: number[] = [];
  let offset = content.indexOf(old);
  while (offset !== -1) {
    occurrences.push(offset);
    offset = content.indexOf(old, offset + 1);
  }
  return occurrences;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The 1-based line a content offset falls on. */
export const lineNumberAt = (content: string, offset: number): number =>
  content.slice(0, offset).split('\n').length;

const occurrenceLines = (content: string, offsets: readonly number[], length: number): string =>
  offsets.map((offset) => lineNumberAt(content, offset + Math.max(length - 1, 0))).join(', ');

const regionFor = (index: LineIndex, firstLine: number, lineCount: number): BlockSpan => {
  const start = index.starts[firstLine];
  const last = index.lines[firstLine + lineCount - 1];
  return { end: index.starts[firstLine + lineCount - 1] + last.length, start };
};

const selectedRank = (count: number, requested: number | undefined, lines: string): number => {
  if (
    requested !== undefined
    && (!Number.isInteger(requested) || requested < 1 || requested > count)
  ) {
    throw new CliError(
      `occurrence ${requested} is outside the ${count} matches on lines ${lines}; expected 1 through ${count}.`,
    );
  }
  if (count === 1) {
    return 1;
  }
  if (requested === undefined) {
    throw new CliError(
      `The block occurs ${count} times on lines ${lines}; set a 1-based occurrence to disambiguate.`,
    );
  }
  return requested;
};

const resolveExactSpan = (content: string, edit: BlockEdit): BlockResolution | null => {
  if (edit.old === '') {
    return {
      occurrences: 1,
      pass: 'exact',
      rank: 1,
      score: 1,
      span: { end: 0, start: 0 },
    };
  }
  const occurrences = exactOccurrences(content, edit.old);
  if (occurrences.length === 0) {
    return null;
  }
  const rank = selectedRank(
    occurrences.length,
    edit.occurrence,
    occurrenceLines(content, occurrences, edit.old.length),
  );
  const start = occurrences[rank - 1];
  return {
    occurrences: occurrences.length,
    pass: 'exact',
    rank,
    score: 1,
    span: { end: start + edit.old.length, start },
  };
};

const splitLines = (content: string): LineIndex => {
  const lines = content.split('\n');
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return { lines, starts };
};

/** Line-aligned windows whose first line the matcher accepts, each scored by similarity. */
export const fuzzyRegions = (
  content: string,
  old: string,
  fuzzy: FuzzyMatcher,
): readonly FuzzyRegion[] => {
  const oldLines = old.split('\n');
  const firstLine = oldLines[0].replace(trailingWhitespace, '');
  if (firstLine === '') {
    return [];
  }
  const index = splitLines(content);
  const regions: FuzzyRegion[] = [];
  const lastStart = index.lines.length - oldLines.length;
  for (let line = 0; line <= lastStart; line += 1) {
    if (fuzzy.locateLine(index.lines[line], firstLine) < 0) {
      continue;
    }
    const span = regionFor(index, line, oldLines.length);
    regions.push({ ...span, score: fuzzy.similarity(content.slice(span.start, span.end), old) });
  }
  return regions;
};

/** Line-aligned regions whose lines equal the old block's lines once trailing space is ignored. */
export const lineNormalizedRegions = (content: string, old: string): readonly BlockSpan[] => {
  const oldLines = old.split('\n').map((line) => line.replace(trailingWhitespace, ''));
  const index = splitLines(content);
  const regions: BlockSpan[] = [];
  const lastStart = index.lines.length - oldLines.length;
  for (let line = 0; line <= lastStart; line += 1) {
    let aligned = true;
    for (let step = 0; step < oldLines.length; step += 1) {
      if (index.lines[line + step].replace(trailingWhitespace, '') !== oldLines[step]) {
        aligned = false;
        break;
      }
    }
    if (aligned) {
      regions.push(regionFor(index, line, oldLines.length));
    }
  }
  return regions;
};

const notFoundMessage = (content: string, old: string): string => {
  const firstLine = old.split('\n')[0].replace(trailingWhitespace, '');
  const hits: number[] = [];
  if (firstLine !== '') {
    const { lines } = splitLines(content);
    for (let line = 0; line < lines.length; line += 1) {
      if (lines[line].includes(firstLine)) {
        hits.push(line + 1);
      }
    }
  }
  const where =
    hits.length === 0
      ? content === ''
        ? 'the target file is empty; seed it with an edit whose old block is empty'
        : 'its first line appears nowhere in the file'
      : `its first line appears on line(s) ${hits.join(', ')}`;
  return `The block was not found (exact, line-normalized, and fuzzy passes all missed): ${where}. Re-read the exact range and copy the block verbatim.`;
};

const resolveFuzzySpan = (
  content: string,
  edit: BlockEdit,
  fuzzy: FuzzyMatcher,
): BlockResolution => {
  const ranked = fuzzyRegions(content, edit.old, fuzzy)
    .filter((region) => region.score >= FUZZY_MIN_SIMILARITY)
    .sort((left, right) => right.score - left.score || left.start - right.start);
  const best = ranked[0];
  if (best === undefined) {
    throw new CliError(notFoundMessage(content, edit.old));
  }
  const runnerUp = ranked[1];
  if (runnerUp !== undefined && best.score - runnerUp.score < FUZZY_MIN_MARGIN) {
    throw new CliError(
      `The block matches ${ranked.length} regions within ${FUZZY_MIN_MARGIN} similarity on lines ${ranked
        .map((region) => lineNumberAt(content, region.start))
        .join(', ')}; re-read the exact range and set occurrence.`,
    );
  }
  return {
    occurrences: ranked.length,
    pass: 'fuzzy',
    rank: 1,
    score: best.score,
    span: { end: best.end, start: best.start },
  };
};

const resolveNormalizedSpan = (content: string, edit: BlockEdit): BlockResolution | null => {
  const regions = lineNormalizedRegions(content, edit.old);
  if (regions.length === 0) {
    return null;
  }
  const rank = selectedRank(
    regions.length,
    edit.occurrence,
    regions.map((region) => lineNumberAt(content, region.start)).join(', '),
  );
  const span = regions[rank - 1];
  return { occurrences: regions.length, pass: 'line-normalized', rank, score: 1, span };
};

/** Applies one edit to one content and proves where it landed. */
export const applyBlockEdit = (
  content: string,
  edit: BlockEdit,
  fuzzy: FuzzyMatcher,
): BlockEditOutcome => {
  const resolution =
    resolveExactSpan(content, edit)
    ?? resolveNormalizedSpan(content, edit)
    ?? resolveFuzzySpan(content, edit, fuzzy);
  const replaced = content.slice(0, resolution.span.start) + edit.new;
  return {
    content: replaced + content.slice(resolution.span.end),
    receipt: {
      endLine: lineNumberAt(content, Math.max(resolution.span.start, resolution.span.end - 1)),
      newBytes: byteLengthOf(edit.new),
      occurrence: resolution.rank,
      occurrences: resolution.occurrences,
      oldBytes: byteLengthOf(edit.old),
      pass: resolution.pass,
      score: resolution.score,
      startLine: lineNumberAt(content, resolution.span.start),
    },
  };
};

/** Applies every edit in order; a later edit sees the result of the earlier ones. */
export const applyEdits = (
  content: string,
  edits: readonly BlockEdit[],
  fuzzy: FuzzyMatcher,
): { readonly content: string; readonly receipts: readonly BlockEditReceipt[] } => {
  let current = content;
  const receipts: BlockEditReceipt[] = [];
  for (const edit of edits) {
    const outcome = applyBlockEdit(current, edit, fuzzy);
    current = outcome.content;
    receipts.push(outcome.receipt);
  }
  return { content: current, receipts };
};

const unknownKeysOf = (record: Record<string, unknown>, allowed: ReadonlySet<string>): string[] =>
  Object.keys(record)
    .filter((key) => !allowed.has(key))
    .sort();

const parseEdit = (entry: unknown, index: number): BlockEdit => {
  if (!isRecord(entry)) {
    throw new UsageError(`edits[${index}] must be an object with old and new strings.`);
  }
  const unknownKeys = unknownKeysOf(entry, EDIT_KEYS);
  if (unknownKeys.length > 0) {
    throw new UsageError(`edits[${index}] has unknown keys: ${unknownKeys.join(', ')}.`);
  }
  const { new: replacement, occurrence, old } = entry;
  if (typeof old !== 'string') {
    throw new UsageError(`edits[${index}].old must be a string; an empty old seeds a new file.`);
  }
  if (typeof replacement !== 'string') {
    throw new UsageError(`edits[${index}].new must be a string.`);
  }
  if (
    occurrence !== undefined
    && (typeof occurrence !== 'number' || !Number.isInteger(occurrence) || occurrence < 1)
  ) {
    throw new UsageError(`edits[${index}].occurrence must be a positive integer.`);
  }
  return {
    new: replacement,
    ...(occurrence === undefined ? {} : { occurrence }),
    old,
  };
};

/** Parses and validates one request; every shape defect is a usage error before any edit runs. */
export const parsePatchFileRequest = (raw: string): PatchFileRequest => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UsageError('The request must be valid JSON.');
  }
  if (!isRecord(parsed)) {
    throw new UsageError('The request must be a JSON object.');
  }
  const unknownKeys = unknownKeysOf(parsed, REQUEST_KEYS);
  if (unknownKeys.length > 0) {
    throw new UsageError(`The request has unknown keys: ${unknownKeys.join(', ')}.`);
  }
  const { edits, file } = parsed;
  if (typeof file !== 'string' || !file.startsWith('/')) {
    throw new UsageError('The request JSON file field must be an absolute path.');
  }
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new UsageError('The request edits must be a non-empty array.');
  }
  return { edits: edits.map((entry, index) => parseEdit(entry, index)), file };
};
