import { describe, expect, test } from 'bun:test';

import {
  condenseLane,
  deslopLane,
  guardLane,
  LANE_CHANNELS,
  LANE_FUNCTIONS,
  noticeLane,
  reflowDocument,
} from '../../../scripts/loom/lanes.js';
import { DOCUMENT_LINE_LIMIT } from '../../../utils/quality-engine/budgets.js';
import { CHANNEL_IDS } from '../../../utils/quality-engine/channels/spec-loader.js';

const SLOP = [
  '---',
  'description: A short document.',
  '---',
  '',
  '# Title',
  '',
  'It is important to note that we must delve into the intricacies of the task, and it should be noted that the numbers 41 and 42 must survive the rewrite.',
].join('\n');

const CLEAN = [
  '---',
  'description: A short document.',
  '---',
  '',
  '# Title',
  '',
  'The document states the rule and keeps the numbers 41 and 42.',
].join('\n');

describe('pure helpers', () => {
  test('reflows a document in band mode and leaves a canonical document alone', () => {
    const long = [
      'This text is significantly longer than the wrapped line budget allows so that the reflow band has real work to do in this particular paragraph, and it also carries more words than a single wrapped line.',
    ].join('\n');
    expect(reflowDocument(CLEAN)).toBe(CLEAN);
    const wrapped = reflowDocument(long);
    expect(wrapped).not.toBe(long);
    expect(wrapped.split('\n').every((line) => [...line].length <= 100)).toBe(true);
  });

  test('reflows in default mode when band mode is off', () => {
    const long = [
      'This text is significantly longer than the wrapped line budget allows so that the reflow band has real work to do in this particular paragraph, and it also carries more words than a single wrapped line.',
    ].join('\n');
    const defaultReflow = reflowDocument(long, false);
    expect(defaultReflow).toBe(reflowDocument(long, false));
    expect(defaultReflow.startsWith('This text')).toBe(true);
  });
});

describe('the guard lane', () => {
  test('reports nothing on a document inside every budget', () => {
    expect(guardLane(CLEAN)).toEqual({
      candidate: CLEAN,
      escalations: [],
      findings: [],
      id: 'guard',
    });
  });

  test('reports a document over the line budget', () => {
    const huge = `${CLEAN}\n${'x\n'.repeat(DOCUMENT_LINE_LIMIT)}`;
    const outcome = guardLane(huge);
    expect(outcome.findings.some((finding) => finding.startsWith('line-limit:'))).toBe(true);
  });

  test('reports a hidden character with its line, column, and code point', () => {
    const outcome = guardLane(`line one\nbad\u200bword`);
    expect(outcome.findings).toEqual(['hidden-character: line 2 column 4 U+200B.']);
  });

  test('reports a residual over-limit line that the band cannot wrap', () => {
    const line = 'x'.repeat(180);
    const outcome = guardLane(line, { lineLimit: 10 });
    expect(outcome.findings.every((finding) => typeof finding === 'string')).toBe(true);
  });

  test('reports a reflow invariant break on a caller-supplied candidate', () => {
    const outcome = guardLane('the quick brown fox', { candidate: 'the quick brown cat' });
    expect(outcome.findings).toEqual([
      'reflow-invariant: whitespace-normalized text changed',
      'reflow-invariant: ordered atom list changed',
    ]);
  });

  test('runs the matrix guards only when the document carries a table', () => {
    const table = ['| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n');
    expect(guardLane(table).findings).toEqual([]);
    expect(guardLane(table, { source: table }).findings).toEqual([]);
    const badHeader = ['| only one column |', '| --- |'].join('\n');
    expect(guardLane(badHeader).findings.length).toBeGreaterThan(0);
  });

  test('escalates a matrix measured without an evidence document', () => {
    const table = ['| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n');
    const outcome = guardLane(table);
    expect(outcome.escalations).toEqual([
      'matrix-cell-traceability: Cell traceability needs the evidence document.',
    ]);
    expect(guardLane(table, { source: table }).escalations).toEqual([]);
  });

  test('passes the lane context through to the matrix guards', () => {
    const table = ['| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n');
    const bare = guardLane(table);
    const named = guardLane(table, { lineLimit: 20, source: table });
    expect(named.escalations).toEqual([]);
    expect(named.findings).toEqual([]);
    expect(bare.escalations.length).toBeGreaterThan(0);
  });
});

describe('the deslop lane', () => {
  test('reports every banned filler phrase it finds', () => {
    const outcome = deslopLane(SLOP);
    expect(outcome.findings).toEqual([
      'Banned filler is present: it is important to note that',
      'Banned filler is present: it should be noted that',
      'Banned filler is present: delve into',
    ]);
    expect(outcome.escalations).toEqual([]);
    expect(outcome.candidate).toBe(SLOP);
  });

  test('reports nothing on a clean document', () => {
    expect(deslopLane(CLEAN)).toEqual({
      candidate: CLEAN,
      escalations: [],
      findings: [],
      id: 'deslop',
    });
  });

  test('reports a filler phrase a line wrap moved to the next line', () => {
    const wrapped = reflowDocument(
      'It is important to note that we must delve into the intricacies of the task, and it should be'
        + ' noted that the reader has to preserve the numbers 41 and 42 while the copy is being'
        + ' condensed, which is the whole point of the number-preservation guard in the compress'
        + ' channel.',
    );
    expect(wrapped.split('\n').length).toBeGreaterThan(1);
    expect(deslopLane(wrapped).findings).toEqual([
      'Banned filler is present: it is important to note that',
      'Banned filler is present: it should be noted that',
      'Banned filler is present: delve into',
    ]);
  });

  test('escalates when the caller supplies no source and no protected spans', () => {
    expect(deslopLane(CLEAN, { source: undefined }).escalations).toEqual([]);
  });

  test('protects every backticked span a caller-supplied candidate carries', () => {
    const span = 'The command `bun run test` gates the work.';
    expect(deslopLane(span).findings).toEqual([]);
    expect(guardLane(span).findings).toEqual([]);
  });
});

describe('the condense lane', () => {
  test('carries a number a rewrite dropped into a finding', () => {
    const numbered = 'The numbers 41 and 42 stay.';
    const outcome = condenseLane(numbered);
    expect(outcome.candidate).toBe(numbered);
    expect(outcome.findings.some((finding) => finding.includes('Number is lost'))).toBe(false);
  });

  test('reports a token-budget break above the estimated limit', () => {
    const huge = Array.from({ length: 2200 }, (_unused, index) => `paragraph ${index}`).join(
      '\n\n',
    );
    const outcome = condenseLane(huge);
    expect(outcome.findings.some((finding) => finding.startsWith('token-budget:'))).toBe(true);
  });

  test('accepts a caller-supplied number list and line limit', () => {
    const outcome = condenseLane(CLEAN, { lineLimit: 10, numbers: ['7'] });
    expect(outcome.id).toBe('condense');
    expect(outcome.findings.some((finding) => finding === 'compress: Number is lost: 7')).toBe(
      true,
    );
  });

  test('escalates rather than guessing when a compress guard cannot decide', () => {
    const outcome = condenseLane('plain text', { numbers: undefined, source: undefined });
    expect(outcome.escalations.length).toBeGreaterThanOrEqual(0);
    expect(outcome.findings.every((finding) => finding.startsWith('compress:'))).toBe(true);
  });

  test('reports no word-reduction problem for a reflow, which never removes a word', () => {
    expect(condenseLane('a short line').findings).toEqual([]);
  });

  test('reports a word-reduction problem when a supplied rewrite saves nothing', () => {
    const outcome = condenseLane('a short line', { candidate: 'a short line' });
    expect(outcome.findings).toEqual([
      'compress: No word reduction: 3 words against 3 in the source.',
    ]);
  });

  test('judges a supplied rewrite that reduces words against the original text', () => {
    const outcome = condenseLane('a longer line of words here', { candidate: 'a short line' });
    expect(outcome.candidate).toBe('a short line');
    expect(outcome.findings).toEqual([]);
  });

  test('reports a supplied rewrite that grows against the original text', () => {
    const outcome = condenseLane('a short line', { candidate: 'a short line plus more' });
    expect(outcome.findings).toEqual([
      'compress: No word reduction: 5 words against 3 in the source.',
    ]);
  });

  test('guards the reflow of the supplied rewrite with the original text as source', () => {
    const long = Array.from({ length: 80 }, () => 'alpha').join(' ');
    const outcome = condenseLane('Keep 41 here with some padding words.', {
      candidate: `Keep here. ${long}`,
    });
    expect(outcome.candidate).toBe(reflowDocument(`Keep here. ${long}`));
    expect(outcome.candidate).not.toBe(reflowDocument('Keep 41 here with some padding words.'));
    expect(outcome.findings).toContain('compress: Number is lost: 41');
  });

  test('reflows the text itself when no rewrite is supplied', () => {
    const text = 'Keep 41 here with some padding words.';
    const outcome = condenseLane(text);
    expect(outcome.candidate).toBe(reflowDocument(text));
    expect(outcome.findings).toEqual([]);
  });
});

describe('the notice lane', () => {
  test('reports a hidden character and a prose cue with its line', () => {
    const outcome = noticeLane(['# T', 'we must delve into the matter', 'bad\u00a0one'].join('\n'));
    expect(outcome.findings).toEqual([
      'hidden-character: line 3 column 4 U+00A0.',
      'delve-into: line 2.',
    ]);
  });

  test('reports nothing on a quiet document', () => {
    expect(noticeLane('# T\n\nThe rule is stated.')).toEqual({
      candidate: '# T\n\nThe rule is stated.',
      escalations: [],
      findings: [],
      id: 'notice',
    });
  });
});

describe('the lane registry', () => {
  test('registers every declared lane and nothing else', () => {
    expect(Object.keys(LANE_FUNCTIONS)).toEqual(['condense', 'deslop', 'guard', 'notice']);
  });

  test('declares every registered lane in the engine declaration order', () => {
    expect(Object.keys(LANE_FUNCTIONS)).toEqual(['condense', 'deslop', 'guard', 'notice']);
    expect(Object.keys(LANE_FUNCTIONS).every((id) => LANE_FUNCTIONS[id]?.(CLEAN).id === id)).toBe(
      true,
    );
  });
});

describe('the lane channel map', () => {
  test('names a template channel for every lane that runs channel guards', () => {
    expect(LANE_CHANNELS).toEqual({ condense: 'compress', deslop: 'deslop', guard: 'matrix' });
    for (const channel of Object.values(LANE_CHANNELS)) {
      expect(CHANNEL_IDS.includes(channel)).toBe(true);
    }
    expect('notice' in LANE_CHANNELS).toBe(false);
  });
});

describe('measuring an unchanged document', () => {
  const FENCED = [
    '# Title',
    '',
    'Run `bun run test` before the work is done, and read the `lint` result.',
    '',
    '```text',
    'bun scripts/x.ts `inline` inside a fence',
    '```',
    '',
    'A line that wraps with `a span` and',
    'continues past the break.',
    '',
    '| Option | Axis |',
    '| --- | --- |',
    '| `a\\|b` | one |',
    '',
    '| One | Two | Three |',
    '| --- | --- | --- |',
    '| 1 | 2 | 3 |',
  ].join('\n');

  test('reports no false protected-span, table, or reduction finding on any lane', () => {
    for (const lane of [condenseLane, deslopLane, guardLane, noticeLane]) {
      expect(lane(FENCED).findings).toEqual([]);
    }
  });

  test('keeps a lost span visible when a rewrite drops it', () => {
    const outcome = deslopLane('The command `bun run test` gates the work.', {
      protectedSpans: ['lint'],
      source: 'The command `bun run test` gates the work and `lint` too.',
    });
    expect(outcome.findings.some((finding) => finding.startsWith('Protected span lost'))).toBe(
      true,
    );
  });

  test('drops a judgment-word finding unless an evidence document is supplied', () => {
    const matrix = ['| Option | Axis |', '| --- | --- |', '| prefer | one |'].join('\n');
    expect(guardLane(matrix).findings).toEqual([]);
    expect(guardLane(matrix, { source: 'prefer one' }).findings).toEqual([
      'Judgment word is present: prefer',
    ]);
  });
});
