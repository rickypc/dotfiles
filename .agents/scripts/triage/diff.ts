/**
 * triage/diff.ts - The diff renderer owned by the triage-for-human skill.
 *
 * Renders original versus payload side by side: removals struck in red, additions in green, at
 * word granularity with character-level refinement on adjacent changed pairs. The reviewer cannot
 * remember a long original, so the diff - not recall - is what makes review fast. Reusable for
 * text, config, and code payloads.
 */

/** One diff operation on one side of the comparison. */
export interface DiffOp {
  readonly kind: 'del' | 'ins' | 'keep';
  readonly text: string;
}

/** Splits text into letter runs, whitespace runs, and everything else, order preserved. */
export const tokenize = (value: string): readonly string[] =>
  value.match(/[\p{L}\p{M}]+|\s+|[^\s\p{L}\p{M}]+/gu) ?? [];

/** HTML entity targets, assembled by concatenation so no literal entity sits in this source. */
const ENTITY_AMPERSAND = `&${'amp;'}`;
const ENTITY_LESS_THAN = `&${'lt;'}`;
const ENTITY_GREATER_THAN = `&${'gt;'}`;

/** Appends every token left on one side as a whole-side deletion or insertion. */
const drainTokens = (
  tokens: readonly string[],
  from: number,
  kind: 'del' | 'ins',
  ops: DiffOp[],
): void => {
  for (let index = from; index < tokens.length; index += 1) {
    ops.push({ kind, text: tokens[index] ?? '' });
  }
};

/** Escapes text for HTML so a payload can never inject markup into the surface. */
export const escapeText = (value: string): string =>
  value
    .replaceAll('&', ENTITY_AMPERSAND)
    .replaceAll('<', ENTITY_LESS_THAN)
    .replaceAll('>', ENTITY_GREATER_THAN);

const isWord = (token: string): boolean => /^[\p{L}\p{M}]+$/u.test(token);

/** Character-level refinement of one adjacent changed word pair, appended to both sides. */
/** Advances the char cursors past one equal character, recording the keep on both sides. */
const keepCharPair = (
  leftWord: string,
  rightWord: string,
  cursors: { a: number; b: number },
  leftOps: DiffOp[],
  rightOps: DiffOp[],
): void => {
  leftOps.push({ kind: 'keep', text: leftWord[cursors.a] ?? '' });
  rightOps.push({ kind: 'keep', text: rightWord[cursors.b] ?? '' });
  cursors.a += 1;
  cursors.b += 1;
};

/** Keeps one matched token pair, advancing both cursors past it. */
const keepTokenPair = (
  leftTokens: readonly string[],
  rightTokens: readonly string[],
  i: number,
  j: number,
  leftOps: DiffOp[],
  rightOps: DiffOp[],
): void => {
  leftOps.push({ kind: 'keep', text: leftTokens[i] ?? '' });
  rightOps.push({ kind: 'keep', text: rightTokens[j] ?? '' });
};

/** Longest-common-subsequence lengths over two token arrays, backtacked by callers. */
const lcsLengths = (left: readonly string[], right: readonly string[]): Uint32Array => {
  const columns = right.length + 1;
  const lengths = new Uint32Array((left.length + 1) * columns);
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      lengths[i * columns + j] =
        left[i] === right[j]
          ? lengths[(i + 1) * columns + j + 1] + 1
          : Math.max(lengths[(i + 1) * columns + j], lengths[i * columns + j + 1]);
    }
  }
  return lengths;
};

/** Renders one side: kept text plain, removals struck red, additions green. */
const renderOps = (ops: readonly DiffOp[]): string =>
  ops
    .map((op) => {
      const text = escapeText(op.text);
      if (op.kind === 'keep') {
        return text;
      }
      const tag = op.kind === 'del' ? 'del' : 'ins';
      return `<${tag}>${text}</${tag}>`;
    })
    .join('');

/** Advances the char cursors past one changed character, recording the drop or the insert. */
const shiftChar = (
  leftWord: string,
  rightWord: string,
  chars: Uint32Array,
  columns: number,
  cursors: { a: number; b: number },
  leftOps: DiffOp[],
  rightOps: DiffOp[],
): void => {
  if (chars[(cursors.a + 1) * columns + cursors.b] >= chars[cursors.a * columns + cursors.b + 1]) {
    leftOps.push({ kind: 'del', text: leftWord[cursors.a] ?? '' });
    cursors.a += 1;
    return;
  }
  rightOps.push({ kind: 'ins', text: rightWord[cursors.b] ?? '' });
  cursors.b += 1;
};

/** Character-level refinement of one adjacent changed word pair, appended to both sides. */
const refineWordPair = (
  leftWord: string,
  rightWord: string,
  leftOps: DiffOp[],
  rightOps: DiffOp[],
): void => {
  const chars = lcsLengths([...leftWord], [...rightWord]);
  const columns = rightWord.length + 1;
  const cursors = { a: 0, b: 0 };
  while (cursors.a < leftWord.length && cursors.b < rightWord.length) {
    if (leftWord[cursors.a] === rightWord[cursors.b]) {
      keepCharPair(leftWord, rightWord, cursors, leftOps, rightOps);
      continue;
    }
    shiftChar(leftWord, rightWord, chars, columns, cursors, leftOps, rightOps);
  }
  for (; cursors.a < leftWord.length; cursors.a += 1) {
    leftOps.push({ kind: 'del', text: leftWord[cursors.a] ?? '' });
  }
  for (; cursors.b < rightWord.length; cursors.b += 1) {
    rightOps.push({ kind: 'ins', text: rightWord[cursors.b] ?? '' });
  }
};

/** Drops or inserts one token, advancing the cursor that moved. */
const shiftToken = (
  leftTokens: readonly string[],
  rightTokens: readonly string[],
  lengths: Uint32Array,
  columns: number,
  i: number,
  j: number,
  leftOps: DiffOp[],
  rightOps: DiffOp[],
): 'left' | 'right' => {
  if (lengths[(i + 1) * columns + j] >= lengths[i * columns + j + 1]) {
    leftOps.push({ kind: 'del', text: leftTokens[i] ?? '' });
    return 'left';
  }
  rightOps.push({ kind: 'ins', text: rightTokens[j] ?? '' });
  return 'right';
};

/** Advances the token cursors past one unmatched token pair, refining words when both are words. */
const shiftTokenPair = (
  leftTokens: readonly string[],
  rightTokens: readonly string[],
  lengths: Uint32Array,
  columns: number,
  cursors: { i: number; j: number },
  leftOps: DiffOp[],
  rightOps: DiffOp[],
): void => {
  if (isWord(leftTokens[cursors.i] ?? '') && isWord(rightTokens[cursors.j] ?? '')) {
    refineWordPair(leftTokens[cursors.i] ?? '', rightTokens[cursors.j] ?? '', leftOps, rightOps);
    cursors.i += 1;
    cursors.j += 1;
    return;
  }
  if (
    shiftToken(leftTokens, rightTokens, lengths, columns, cursors.i, cursors.j, leftOps, rightOps)
    === 'left'
  ) {
    cursors.i += 1;
    return;
  }
  cursors.j += 1;
};

/** Whether the token pair at these cursors is a matched LCS pair. */
const tokensMatch = (
  leftTokens: readonly string[],
  rightTokens: readonly string[],
  lengths: Uint32Array,
  columns: number,
  i: number,
  j: number,
): boolean =>
  leftTokens[i] === rightTokens[j]
  && lengths[i * columns + j] === lengths[(i + 1) * columns + j + 1] + 1;

/** Token-level LCS, with char-level refinement for adjacent changed word pairs. */
export const diffOps = (
  left: string,
  right: string,
): { readonly leftOps: readonly DiffOp[]; readonly rightOps: readonly DiffOp[] } => {
  const leftTokens = tokenize(left);
  const rightTokens = tokenize(right);
  const lengths = lcsLengths(leftTokens, rightTokens);
  const columns = rightTokens.length + 1;
  const leftOps: DiffOp[] = [];
  const rightOps: DiffOp[] = [];
  const cursors = { i: 0, j: 0 };
  while (cursors.i < leftTokens.length && cursors.j < rightTokens.length) {
    if (tokensMatch(leftTokens, rightTokens, lengths, columns, cursors.i, cursors.j)) {
      keepTokenPair(leftTokens, rightTokens, cursors.i, cursors.j, leftOps, rightOps);
      cursors.i += 1;
      cursors.j += 1;
      continue;
    }
    shiftTokenPair(leftTokens, rightTokens, lengths, columns, cursors, leftOps, rightOps);
  }
  drainTokens(leftTokens, cursors.i, 'del', leftOps);
  drainTokens(rightTokens, cursors.j, 'ins', rightOps);
  return { leftOps, rightOps };
};

/** Original with red removals, payload with green additions, as HTML. */
export const diffHtml = (
  original: string,
  payload: string,
): { readonly originalHtml: string; readonly payloadHtml: string } => {
  const { leftOps, rightOps } = diffOps(original, payload);
  return { originalHtml: renderOps(leftOps), payloadHtml: renderOps(rightOps) };
};
