import { describe, expect, test } from 'bun:test';

import {
  backtickedSpansOf,
  bannedFillerIn,
  COMPRESS_GUARDS,
  DESLOP_GUARDS,
  GUARD_REGISTRY,
  guardIdsFor,
  judgmentWordsIn,
  lostNumbersOf,
  MATRIX_GUARDS,
  modalForces,
  modalLossesOf,
  numbersOf,
  runChannelGuards,
} from '../../../../../scripts/evals/engine/channels/guards.js';

const emptyContext = {
  mustSurvivePhrases: [],
  protectedSpans: [],
} as const;

describe('channel guard sets', () => {
  test('each channel names a distinct guard set', () => {
    expect(guardIdsFor('compress')).toEqual(COMPRESS_GUARDS);
    expect(guardIdsFor('deslop')).toEqual(DESLOP_GUARDS);
    expect(guardIdsFor('matrix')).toEqual(MATRIX_GUARDS);
  });

  test('every guard in a channel set is registered', () => {
    for (const id of [...COMPRESS_GUARDS, ...DESLOP_GUARDS, ...MATRIX_GUARDS]) {
      expect(GUARD_REGISTRY[id]?.id).toBe(id);
    }
  });

  test('an unknown channel falls back to the matrix guard set', () => {
    expect(guardIdsFor('unknown')).toEqual(MATRIX_GUARDS);
  });
});

describe('protected span helpers', () => {
  test('extracts every backticked span', () => {
    expect(backtickedSpansOf('keep `must` and `scripts/x.ts` verbatim')).toEqual([
      'must',
      'scripts/x.ts',
    ]);
  });

  test('skips a backticked span inside a fenced block', () => {
    const fenced = ['before `keep` me', '```text', '`not a span`', '```', 'after `real`'].join(
      '\n',
    );
    expect(backtickedSpansOf(fenced)).toEqual(['keep', 'real']);
  });

  test('reports a fenced occurrence the candidate dropped', () => {
    const run = runChannelGuards('compress', 'the must rule', {
      ...emptyContext,
      protectedSpans: ['must'],
      source: 'keep `must` in the rule',
    });
    expect(run.problems).toContain('Protected span lost 1 of 1 backticked occurrences: must');
    expect(run.undecided).toEqual([]);
  });

  test('accepts a span kept inside its backticks', () => {
    const run = runChannelGuards('compress', 'keep `must` here', {
      ...emptyContext,
      protectedSpans: ['must'],
      source: 'keep `must` here',
    });
    expect(run.problems.filter((problem) => problem.startsWith('Protected span'))).toEqual([]);
  });
});

describe('must-survive phrases', () => {
  test('reports a dropped phrase', () => {
    const run = runChannelGuards('compress', 'gone', {
      ...emptyContext,
      mustSurvivePhrases: ['the never-worse gate'],
    });
    expect(run.problems).toContain('Must-survive phrase is missing: the never-worse gate');
  });

  test('accepts a kept phrase', () => {
    const run = runChannelGuards('compress', 'the never-worse gate holds', {
      ...emptyContext,
      mustSurvivePhrases: ['the never-worse gate'],
    });
    expect(run.problems).toEqual([]);
  });
});

describe('number and modal preservation', () => {
  test('reads every number in declaration order, repeats included', () => {
    expect(numbersOf('a 41 b 42.5 c 41')).toEqual(['41', '42.5', '41']);
    expect(numbersOf('no numbers here')).toEqual([]);
  });

  test('lists numbers the candidate lost as a multiset difference', () => {
    expect(lostNumbersOf('12 tokens and 4050 probes', '12 tokens')).toEqual(['4050']);
    expect(lostNumbersOf('41 42 42 7', '42')).toEqual(['41', '42', '7']);
    expect(lostNumbersOf('', '')).toEqual([]);
  });

  test('reports no loss when every number survives', () => {
    expect(lostNumbersOf('12 tokens', 'the 12 tokens')).toEqual([]);
    expect(lostNumbersOf('41 42', '42 41')).toEqual([]);
  });

  test('lists a modal force that lost occurrences', () => {
    expect(modalLossesOf('must hold and must never regress', 'must hold')).toEqual([
      'Modal must lost 1 of 2 occurrences.',
    ]);
  });

  test('accepts a candidate that keeps every modal occurrence', () => {
    expect(
      modalLossesOf('must hold, should check, may extend', 'must hold, should check, may extend'),
    ).toEqual([]);
  });

  test('carries number losses into the guard run', () => {
    const run = runChannelGuards('compress', '12 tokens', {
      ...emptyContext,
      numbers: ['4050'],
    });
    expect(run.problems).toContain('Number is lost: 4050');
  });

  test('escalates a channel whose registry holds no guard for an id', () => {
    const run = runChannelGuards(
      'matrix',
      '| Option | Tokens |\n| --- | --- |\n| A | 1 |',
      {
        ...emptyContext,
      },
      {},
    );
    expect(run.undecided).toContainEqual({
      id: 'matrix-cell-traceability',
      reason: 'No guard is registered for matrix-cell-traceability.',
    });
  });
  test('lists every modal force the registry measures', () => {
    expect([...modalForces]).toEqual(['must', 'should', 'may']);
  });
  test('carries modal losses into the guard run', () => {
    const run = runChannelGuards('compress', 'must hold', {
      ...emptyContext,
      modalLosses: ['Modal must lost 1 of 2 occurrences.'],
    });
    expect(run.problems).toContain('Modal force changed: Modal must lost 1 of 2 occurrences.');
  });
});

describe('compress word reduction and reflow width', () => {
  test('accepts a shorter candidate', () => {
    const run = runChannelGuards('compress', 'one short line', {
      ...emptyContext,
      source: 'one much longer source passage with many words in it',
    });
    expect(run.problems.filter((problem) => problem.startsWith('No word reduction'))).toEqual([]);
  });

  test('rejects a candidate that is not shorter', () => {
    const run = runChannelGuards(
      'compress',
      'one much longer source passage with many words in it',
      {
        ...emptyContext,
        source: 'one much longer source passage with many words in it',
      },
    );
    expect(run.problems).toContain('No word reduction: 10 words against 10 in the source.');
  });

  test('rejects a candidate that saves fewer than ten percent of the source words', () => {
    const source = 'one two three four five six seven eight nine ten eleven twelve';
    const run = runChannelGuards(
      'compress',
      'one two three four five six seven eight nine ten eleven',
      {
        ...emptyContext,
        source,
      },
    );
    expect(run.problems).toContain(
      'Weak reduction: 1 of 12 words saved; at least 10 percent is required.',
    );
  });

  test('accepts a candidate that saves ten percent of the source words', () => {
    const source = 'one two three four five six seven eight nine ten';
    const run = runChannelGuards('compress', 'one two three four five six seven eight nine', {
      ...emptyContext,
      source,
    });
    expect(run.problems.filter((problem) => problem.startsWith('Weak reduction'))).toEqual([]);
  });

  test('escalates when the source passage is missing', () => {
    const run = runChannelGuards('compress', 'any candidate', emptyContext);
    expect(run.undecided).toEqual([
      {
        id: 'word-reduction',
        reason: 'Word reduction needs the source passage to compare against.',
      },
    ]);
  });

  test('rejects a line beyond the reflow band', () => {
    const run = runChannelGuards('compress', 'x'.repeat(101), { ...emptyContext, lineLimit: 100 });
    expect(run.problems.some((problem) => problem.startsWith('Line exceeds 100 characters'))).toBe(
      true,
    );
  });

  test('accepts a line inside the reflow band', () => {
    const run = runChannelGuards('compress', 'x'.repeat(100), { ...emptyContext, lineLimit: 100 });
    expect(run.problems.filter((problem) => problem.startsWith('Line exceeds'))).toEqual([]);
  });
});

describe('deslop guards', () => {
  test('lists banned filler the candidate kept', () => {
    expect(bannedFillerIn('It is important to note that the gate holds seamlessly.')).toEqual([
      'it is important to note that',
      'seamlessly',
    ]);
  });

  test('reports banned filler as a problem', () => {
    const run = runChannelGuards('deslop', 'Furthermore, the gate holds.', emptyContext);
    expect(run.problems).toContain('Banned filler is present: furthermore');
  });

  test('keeps a banned phrase that sits inside a protected span', () => {
    const run = runChannelGuards('deslop', 'the `seamlessly` flag', {
      ...emptyContext,
      protectedSpans: ['seamlessly'],
    });
    expect(run.problems).toContain('Banned filler is retained because it is protected: seamlessly');
  });

  test('rejects a candidate that grew past the word bound', () => {
    const run = runChannelGuards(
      'deslop',
      'one two three four five six seven eight nine ten eleven',
      {
        ...emptyContext,
        source: 'one two three four five',
      },
    );
    expect(
      run.problems.some((problem) => problem.startsWith('The candidate grew by 6 words')),
    ).toBe(true);
  });

  test('escalates the word bound without a source passage', () => {
    const run = runChannelGuards('deslop', 'any candidate', emptyContext);
    expect(run.undecided).toEqual([
      { id: 'deslop-word-bound', reason: 'The deslop word bound needs the source passage.' },
    ]);
  });
});

describe('matrix guards', () => {
  const table = [
    '| Option | Tokens | Source |',
    '| --- | --- | --- |',
    '| A | 12 | none |',
    '| B | not stated | none |',
  ].join('\n');

  test('accepts a well-formed table', () => {
    const run = runChannelGuards('matrix', table, { ...emptyContext, source: 'A 12 tokens' });
    expect(run.problems).toEqual([]);
    expect(run.undecided).toEqual([]);
  });

  test('rejects a table without a separator row', () => {
    const run = runChannelGuards('matrix', '| Option | Tokens |', emptyContext);
    expect(run.problems).toContain('A matrix needs a header row and at least one data row.');
  });

  test('rejects a separator row that is not dashes', () => {
    const run = runChannelGuards(
      'matrix',
      '| Option | Tokens |\n| a | b |\n| A | 1 |',
      emptyContext,
    );
    expect(run.problems).toContain('The matrix separator row must be dashes under every column.');
  });

  test('rejects a header with a single column', () => {
    const run = runChannelGuards('matrix', '| Option |\n| --- |\n| A |', emptyContext);
    expect(run.problems).toContain(
      'A matrix header needs an Option column and at least one axis column.',
    );
  });

  test('rejects a row whose cell count differs', () => {
    const run = runChannelGuards(
      'matrix',
      '| Option | Tokens | Source |\n| --- | --- | --- |\n| A | 12 |',
      emptyContext,
    );
    expect(run.problems).toContain('Row 2 has 2 cells against 3 columns.');
  });

  test('rejects a cell the evidence document does not support', () => {
    const twoAxis = [
      '| Option | Tokens | Loss |',
      '| --- | --- | --- |',
      '| A | 12 tokens | none |',
      '| B | not stated | none |',
    ].join('\n');
    const run = runChannelGuards('matrix', twoAxis, {
      ...emptyContext,
      source: 'A holds 12 of them',
    });
    expect(run.problems).toContain(
      'Cell states text the evidence document does not contain: 12 tokens',
    );
  });

  test('escalates traceability without the evidence document', () => {
    const run = runChannelGuards('matrix', table, emptyContext);
    expect(run.undecided).toEqual([
      { id: 'matrix-cell-traceability', reason: 'Cell traceability needs the evidence document.' },
    ]);
  });

  test('rejects a judgment word in a cell', () => {
    const run = runChannelGuards(
      'matrix',
      '| Option | Verdict |\n| --- | --- |\n| A | best |',
      emptyContext,
    );
    expect(run.problems).toContain('Judgment word is present: best');
  });

  test('lists the judgment words a text carries', () => {
    expect(judgmentWordsIn('the best and worst options, with the worse one recommended')).toEqual([
      'best',
      'worst',
      'worse',
      'recommended',
    ]);
  });

  test('ignores a short span that only appears inside longer words', () => {
    const run = runChannelGuards('compress', '`k` keeps working tracks', {
      ...emptyContext,
      protectedSpans: ['k'],
      source: '`k` holds',
    });
    expect(run.problems).not.toContain('Protected span appears outside its backticks: k');
  });

  test('reports a span that gained a bare occurrence', () => {
    const run = runChannelGuards('compress', '`must` and must and must again', {
      ...emptyContext,
      protectedSpans: ['must'],
      source: '`must` holds',
    });
    expect(run.problems).toContain('Protected span appears outside its backticks: must');
  });

  test('keeps a judgment word that sits inside a protected span', () => {
    const run = runChannelGuards('matrix', '| Option | Verdict |\n| --- | --- |\n| A | best |', {
      ...emptyContext,
      protectedSpans: ['best option'],
    });
    expect(run.problems).toContain('Judgment word is retained because it is protected: best');
  });
  test('accepts a deslop candidate inside the word bound', () => {
    const run = runChannelGuards('deslop', 'the gate holds', {
      ...emptyContext,
      source: 'the gate holds today',
    });
    expect(run.problems.filter((problem) => problem.startsWith('The candidate grew'))).toEqual([]);
  });

  test('escalates the traceability guard when the evidence document is absent', () => {
    const run = runChannelGuards(
      'matrix',
      '| Option | Tokens |\n| --- | --- |\n| A | 1 |',
      emptyContext,
    );
    expect(run.undecided).toEqual([
      {
        id: 'matrix-cell-traceability',
        reason: 'Cell traceability needs the evidence document.',
      },
    ]);
  });
});

describe('reflow width over a whole document', () => {
  const long = 'x'.repeat(150);

  test('ignores a fenced line, a frontmatter line, and an inline code span', () => {
    const text = ['---', `key: ${long}`, '---', '```text', long, '```', `run \`${long}\` now`].join(
      '\n',
    );
    const run = runChannelGuards('compress', text, { ...emptyContext, lineLimit: 100 });
    expect(run.problems.filter((problem) => problem.startsWith('Line exceeds'))).toEqual([]);
  });

  test('rejects a long prose line that follows a frontmatter block and a fence', () => {
    const text = ['---', 'key: v', '---', '```text', 'code', '```', 'y'.repeat(120)].join('\n');
    const run = runChannelGuards('compress', text, { ...emptyContext, lineLimit: 100 });
    expect(run.problems).toEqual([`Line exceeds 100 characters: ${'y'.repeat(60)}`]);
  });
});

describe('table parsing over a whole document', () => {
  test('ignores a table inside a code fence', () => {
    const table = ['| Option | Axis |', '| --- | --- |', '| a | x |'].join('\n');
    const fenced = ['```', '| lone | row |', '```'].join('\n');
    const text = [table, '', fenced, ''].join('\n');
    expect(runChannelGuards('matrix', text, emptyContext).problems).toEqual([]);
  });

  test('keeps an escaped pipe and a code-span pipe inside their cell', () => {
    const table = ['| Option | Axis |', '| --- | --- |', '| `a|b` | x\\|y |', '| c | d |'].join(
      '\n',
    );
    expect(runChannelGuards('matrix', table, emptyContext).problems).toEqual([]);
  });

  test('judges each table of a document against its own width', () => {
    const text = [
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      'text',
      '',
      '| X | Y | Z |',
      '| --- | --- | --- |',
      '| 1 | 2 |',
    ].join('\n');
    const rows = runChannelGuards('matrix', text, emptyContext).problems.filter((problem) =>
      problem.startsWith('Row'),
    );
    expect(rows).toEqual(['Row 2 has 2 cells against 3 columns.']);
  });
});

describe('fence-aware matrix guards', () => {
  const real = ['| Option | Axis |', '| --- | --- |', '| a | x |'];
  const problemsOf = (
    lines: readonly string[],
    context: Parameters<typeof runChannelGuards>[2] = emptyContext,
  ) => runChannelGuards('matrix', lines.join('\n'), context).problems;

  test('a table that exists only inside a tilde fence is not a matrix', () => {
    expect(problemsOf(['~~~', ...real, '~~~'])).toEqual([
      'A matrix needs a header row and at least one data row.',
    ]);
  });

  test('a backtick fence of four closes only on a run of four or more', () => {
    const lines = [...real, '````', '```', '| p | q |', '| r |', '```', '````'];
    expect(problemsOf(lines)).toEqual([]);
  });

  test('a tilde fence is not closed by a backtick fence and ignores its pipe rows', () => {
    const lines = [...real, '~~~', '```', '| p | q |', '| r |', '```', '~~~'];
    expect(problemsOf(lines)).toEqual([]);
  });

  test('a fence closes on a longer run of its own character and no other text', () => {
    const lines = [...real, '~~~', '| p | q |', '| r |', '~~~~~', 'after'];
    expect(problemsOf(lines)).toEqual([]);
    const open = [...real, '```', '``` not a close', '| p | q |', '| r |', '```'];
    expect(problemsOf(open)).toEqual([]);
  });

  test('fenced rows never reach the traceability guard', () => {
    const lines = [
      ...real,
      '~~~',
      '| Option | Axis | Extra |',
      '| --- | --- | --- |',
      '| z | invented | w |',
      '~~~',
    ];
    expect(problemsOf(lines, { ...emptyContext, source: 'x' })).toEqual([]);
  });

  test('a long line inside a tilde fence is not a reflow finding', () => {
    const text = ['~~~text', 'x'.repeat(150), '~~~', '````', '```', 'y'.repeat(150), '```', '````'];
    const run = runChannelGuards('compress', text.join('\n'), { ...emptyContext, lineLimit: 100 });
    expect(run.problems.filter((problem) => problem.startsWith('Line exceeds'))).toEqual([]);
  });
});

describe('matrix cells and code spans', () => {
  const table = (row: string): string => ['| Option | Axis |', '| --- | --- |', row].join('\n');

  test('a double-backtick span holding a pipe stays one cell', () => {
    expect(runChannelGuards('matrix', table('| ``a|b`` | x |'), emptyContext).problems).toEqual([]);
  });

  test('a single backtick inside a double-backtick span does not close it', () => {
    expect(runChannelGuards('matrix', table('| ``a`|b`` | x |'), emptyContext).problems).toEqual(
      [],
    );
  });

  test('a pipe after a closed span still separates cells', () => {
    const run = runChannelGuards('matrix', table('| ``a`` | `b` | x |'), emptyContext);
    expect(run.problems).toEqual(['Row 2 has 3 cells against 2 columns.']);
  });

  test('a single-backtick span holding a pipe stays one cell', () => {
    expect(runChannelGuards('matrix', table('| `a|b` | x |'), emptyContext).problems).toEqual([]);
  });
});
