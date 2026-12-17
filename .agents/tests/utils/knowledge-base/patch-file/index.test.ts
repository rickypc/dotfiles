import { describe, expect, test } from 'bun:test';
import {
  applyBlockEdit,
  applyEdits,
  countLines,
  diffMatchPatchMatcher,
  exactOccurrences,
  type FuzzyMatcher,
  fuzzyRegions,
  lineNormalizedRegions,
  lineNumberAt,
  parsePatchFileRequest,
} from '../../../../utils/knowledge-base/patch-file/index.js';

/**
 * Behavior matrix for the deterministic block-edit engine.
 *
 * The production change each group must catch: a resolver that accepts zero matches, an ambiguous
 * block, a sub-threshold fuzzy region, or a receipt whose lines and bytes do not match the applied
 * span. The fuzzy matcher is injected as a typed fake everywhere except the one real-library
 * integration block, so pass selection and thresholds are proven without bitap cost.
 */

const noFuzzy: FuzzyMatcher = { locateLine: () => -1, similarity: () => 0 };

/** A fake keyed by the window the engine asks about, and by the lines it may start from. */
const windowFuzzy = (
  scoreOf: (window: string) => number,
  startsWith: (line: string) => boolean,
): FuzzyMatcher => ({
  locateLine: (line) => (startsWith(line) ? 1 : -1),
  similarity: (window) => scoreOf(window),
});

const content = 'const alpha = 1;\nconst beta = 2;\nconst gamma = 3;\n';
const betaLine = { end: 32, start: 17 };

describe('countLines and lineNumberAt', () => {
  test('counts logical lines and maps offsets to 1-based lines', () => {
    expect(countLines('')).toBe(1);
    expect(countLines('a\nb')).toBe(2);
    expect(countLines('a\n')).toBe(2);
    expect(lineNumberAt(content, 0)).toBe(1);
    expect(lineNumberAt(content, 17)).toBe(2);
    expect(lineNumberAt(content, 33)).toBe(3);
    expect(lineNumberAt(content, content.length)).toBe(4);
  });
});

describe('exactOccurrences', () => {
  test('finds one, many, overlapping, and zero occurrences', () => {
    expect(exactOccurrences(content, 'beta')).toEqual([23]);
    expect(exactOccurrences('a\nb\na\nb\n', 'a\n')).toEqual([0, 4]);
    expect(exactOccurrences('aaa', 'aa')).toEqual([0, 1]);
    expect(exactOccurrences(content, 'delta')).toEqual([]);
  });
});

describe('lineNormalizedRegions', () => {
  test('matches exact lines and ignores per-line trailing whitespace', () => {
    expect(lineNormalizedRegions(content, 'const beta = 2;')).toEqual([betaLine]);
    const crlf = 'const alpha = 1;\r\nconst beta = 2;  \r\nconst gamma = 3;\r\n';
    expect(lineNormalizedRegions(crlf, 'const beta = 2;')).toEqual([{ end: 36, start: 18 }]);
  });

  test('reports zero regions for a miss and two regions for a repeated block', () => {
    expect(lineNormalizedRegions(content, 'const delta = 0;')).toEqual([]);
    expect(lineNormalizedRegions('a\nb\n', 'a\nb\nc\nd\ne\n')).toEqual([]);
    expect(lineNormalizedRegions('x\nsame\ny\nsame\nz\n', 'same').length).toBe(2);
  });
});

describe('fuzzyRegions', () => {
  test('scores only windows whose first line the matcher locates', () => {
    const regions = fuzzyRegions(
      content,
      'const beta = 2;',
      windowFuzzy(
        (window) => (window === 'const beta = 2;' ? 0.97 : 0.1),
        (line) => line.includes('const beta'),
      ),
    );
    expect(regions).toEqual([{ ...betaLine, score: 0.97 }]);
  });

  test('returns none when the matcher locates no line or the block starts empty', () => {
    expect(fuzzyRegions(content, 'const beta = 2;', noFuzzy)).toEqual([]);
    expect(
      fuzzyRegions(
        content,
        '\nconst beta = 2;',
        windowFuzzy(
          () => 0.97,
          () => true,
        ),
      ),
    ).toEqual([]);
  });
});

describe('applyBlockEdit', () => {
  test('replaces an exact unique block and proves the span', () => {
    const outcome = applyBlockEdit(
      content,
      { new: 'const beta = 22;', old: 'const beta = 2;' },
      noFuzzy,
    );
    expect(outcome.content).toBe('const alpha = 1;\nconst beta = 22;\nconst gamma = 3;\n');
    expect(outcome.receipt).toEqual({
      endLine: 2,
      newBytes: 16,
      occurrence: 1,
      occurrences: 1,
      oldBytes: 15,
      pass: 'exact',
      score: 1,
      startLine: 2,
    });
  });

  test('deletes a block when the replacement is empty', () => {
    const source = 'a\ndrop\nkeep\nb\n';
    const outcome = applyBlockEdit(source, { new: '', old: 'drop\n' }, noFuzzy);
    expect(outcome.content).toBe('a\nkeep\nb\n');
    expect(outcome.receipt.newBytes).toBe(0);
    expect(outcome.receipt.startLine).toBe(2);
  });

  test('refuses an ambiguous block and names the lines before any edit', () => {
    const source = 'a\ndup\nb\ndup\nc\n';
    const attempt = () => applyBlockEdit(source, { new: 'x', old: 'dup' }, noFuzzy);
    expect(attempt).toThrow('occurs 2 times on lines 2, 4');
  });

  test('applies a chosen occurrence and records it', () => {
    const source = 'a\ndup\nb\ndup\nc\n';
    const outcome = applyBlockEdit(source, { new: 'x', occurrence: 2, old: 'dup' }, noFuzzy);
    expect(outcome.content).toBe('a\ndup\nb\nx\nc\n');
    expect(outcome.receipt.occurrence).toBe(2);
    expect(outcome.receipt.occurrences).toBe(2);
  });

  test('refuses an occurrence outside the match count', () => {
    const source = 'a\ndup\nb\ndup\nc\n';
    const attempt = () => applyBlockEdit(source, { new: 'x', occurrence: 5, old: 'dup' }, noFuzzy);
    expect(attempt).toThrow('occurrence 5 is outside the 2 matches');
    const single = () =>
      applyBlockEdit('a\ndup\nb\n', { new: 'x', occurrence: 3, old: 'dup' }, noFuzzy);
    expect(single).toThrow('occurrence 3 is outside the 1 matches');
    const fractional = () =>
      applyBlockEdit(source, { new: 'x', occurrence: 1.5, old: 'dup' }, noFuzzy);
    expect(fractional).toThrow('occurrence 1.5 is outside the 2 matches');
  });

  test('falls back to the line-normalized pass for whitespace drift', () => {
    const source = 'const alpha = 1;\nconst beta = 2;  \nconst gamma = 3;\n';
    const outcome = applyBlockEdit(
      source,
      { new: 'const beta = 22;', old: 'const beta = 2;   ' },
      noFuzzy,
    );
    expect(outcome.content).toBe('const alpha = 1;\nconst beta = 22;\nconst gamma = 3;\n');
    expect(outcome.receipt.pass).toBe('line-normalized');
    expect(outcome.receipt.startLine).toBe(2);
    expect(outcome.receipt.endLine).toBe(2);
  });

  test('refuses an ambiguous normalized block without an occurrence', () => {
    const source = 'a\ndup \nb\ndup\t\nc\n';
    const attempt = () => applyBlockEdit(source, { new: 'x', old: 'dup  ' }, noFuzzy);
    expect(attempt).toThrow('occurs 2 times on lines 2, 4');
  });

  test('uses the fuzzy pass only above the similarity threshold', () => {
    const source = 'a\nconst beta = 2;\nb\n';
    const outcome = applyBlockEdit(
      source,
      { new: 'const beta = 22;', old: 'const beta = 22' },
      windowFuzzy(
        (window) => (window === 'const beta = 2;' ? 0.9 : 0.1),
        (line) => line.startsWith('const beta'),
      ),
    );
    expect(outcome.content).toBe('a\nconst beta = 22;\nb\n');
    expect(outcome.receipt.pass).toBe('fuzzy');
    expect(outcome.receipt.score).toBe(0.9);

    const weak = () =>
      applyBlockEdit(
        source,
        { new: 'x', old: 'const beta = 22' },
        windowFuzzy(
          (window) => (window === 'const beta = 2;' ? 0.79 : 0.1),
          (line) => line.startsWith('const beta'),
        ),
      );
    expect(weak).toThrow('was not found');
  });

  test('refuses a fuzzy near-tie instead of guessing a location', () => {
    const source = 'a\nsame here\nb\nsame there\nc\n';
    const attempt = () =>
      applyBlockEdit(
        source,
        { new: 'x', old: 'same heer' },
        windowFuzzy(
          () => 0.9,
          (line) => line.startsWith('same'),
        ),
      );
    expect(attempt).toThrow('matches 2 regions within 0.05');
  });

  test('refuses a block found nowhere and hints where its first line lives', () => {
    const source = 'a\nconst beta = 2;\nb\n';
    const attempt = () =>
      applyBlockEdit(source, { new: 'x', old: 'const beta = 2;\nconst delta = 0;' }, noFuzzy);
    expect(attempt).toThrow('its first line appears on line(s) 2');

    const absent = () => applyBlockEdit(source, { new: 'x', old: 'const delta = 9;' }, noFuzzy);
    expect(absent).toThrow('appears nowhere in the file');
  });
});

describe('applyBlockEdit insertion', () => {
  test('seeds an empty document from an empty old block at offset zero', () => {
    const outcome = applyBlockEdit('', { new: 'const alpha = 1;\n', old: '' }, noFuzzy);
    expect(outcome.content).toBe('const alpha = 1;\n');
    expect(outcome.receipt).toEqual({
      endLine: 1,
      newBytes: 17,
      occurrence: 1,
      occurrences: 1,
      oldBytes: 0,
      pass: 'exact',
      score: 1,
      startLine: 1,
    });
  });

  test('inserts an empty old block at the start of existing content', () => {
    const outcome = applyBlockEdit(content, { new: 'start\n', old: '' }, noFuzzy);
    expect(outcome.content).toBe('start\nconst alpha = 1;\nconst beta = 2;\nconst gamma = 3;\n');
    expect(outcome.receipt.startLine).toBe(1);
    expect(outcome.receipt.endLine).toBe(1);
  });
});

describe('applyEdits', () => {
  test('applies edits in order, each seeing the previous result', () => {
    const source = 'one\ntwo\nthree\n';
    const applied = applyEdits(
      source,
      [
        { new: 'ONE', old: 'one' },
        { new: 'TWO', old: 'two' },
      ],
      noFuzzy,
    );
    expect(applied.content).toBe('ONE\nTWO\nthree\n');
    expect(applied.receipts.map((receipt) => receipt.pass)).toEqual(['exact', 'exact']);
  });

  test('seeds a new file then edits inside the seeded content', () => {
    const applied = applyEdits(
      '',
      [
        { new: 'alpha\nbeta\n', old: '' },
        { new: 'BETA', old: 'beta' },
      ],
      noFuzzy,
    );
    expect(applied.content).toBe('alpha\nBETA\n');
    expect(applied.receipts.map((receipt) => receipt.pass)).toEqual(['exact', 'exact']);
    expect(applied.receipts[1]?.startLine).toBe(2);
  });

  test('applies a later edit inside the region an earlier edit produced', () => {
    const source = 'header\nbody\nfooter\n';
    const applied = applyEdits(
      source,
      [
        { new: 'HEAD', old: 'header' },
        { new: 'HEAD-v2', old: 'HEAD' },
      ],
      noFuzzy,
    );
    expect(applied.content).toBe('HEAD-v2\nbody\nfooter\n');
    expect(applied.receipts.map((receipt) => receipt.startLine)).toEqual([1, 1]);
  });
});

describe('parsePatchFileRequest', () => {
  test('accepts a minimal request and every optional field', () => {
    expect(parsePatchFileRequest('{"file":"/w/a.txt","edits":[{"old":"a","new":"b"}]}')).toEqual({
      edits: [{ new: 'b', old: 'a' }],
      file: '/w/a.txt',
    });
    expect(
      parsePatchFileRequest('{"file":"/w/a.txt","edits":[{"new":"","occurrence":2,"old":"a"}]}'),
    ).toEqual({ edits: [{ new: '', occurrence: 2, old: 'a' }], file: '/w/a.txt' });
    expect(parsePatchFileRequest('{"file":"/w/a.txt","edits":[{"new":"b","old":""}]}')).toEqual({
      edits: [{ new: 'b', old: '' }],
      file: '/w/a.txt',
    });
  });

  test.each([
    ['invalid JSON', '{bad', 'valid JSON'],
    ['a non-object request', '["file"]', 'a JSON object'],
    ['an unknown request key', '{"file":"/w/a","edits":[],"mode":"x"}', 'unknown keys: mode'],
    ['a missing file', '{"edits":[{"old":"a","new":"b"}]}', 'absolute path'],
    ['a relative file', '{"file":"w/a","edits":[{"old":"a","new":"b"}]}', 'absolute path'],
    ['an empty edits array', '{"file":"/w/a","edits":[]}', 'non-empty array'],
    ['a non-array edits field', '{"file":"/w/a","edits":{}}', 'non-empty array'],
    ['a non-string old block', '{"file":"/w/a","edits":[{"old":5,"new":"b"}]}', 'must be a string'],
    ['a missing new block', '{"file":"/w/a","edits":[{"old":"a"}]}', 'must be a string'],
    [
      'an unknown edit key',
      '{"file":"/w/a","edits":[{"old":"a","new":"b","at":1}]}',
      'unknown keys: at',
    ],
    ['a non-object edit entry', '{"file":"/w/a","edits":["a"]}', 'edits[0]'],
  ])('rejects %s', (_label, raw, fragment) => {
    expect(() => parsePatchFileRequest(raw)).toThrow(fragment);
  });

  test.each([
    ['a zero occurrence', '{"file":"/w/a","edits":[{"old":"a","new":"b","occurrence":0}]}'],
    ['a fractional occurrence', '{"file":"/w/a","edits":[{"old":"a","new":"b","occurrence":1.5}]}'],
    ['a string occurrence', '{"file":"/w/a","edits":[{"old":"a","new":"b","occurrence":"2"}]}'],
  ])('rejects %s', (_label, raw) => {
    expect(() => parsePatchFileRequest(raw)).toThrow('positive integer');
  });
});

describe('diffMatchPatchMatcher', () => {
  const matcher = diffMatchPatchMatcher();

  test('locates and scores through the real library deterministically', () => {
    expect(matcher.locateLine('  const beta = 2;', 'const beta = 2;')).toBeGreaterThanOrEqual(0);
    expect(matcher.locateLine('nothing here', 'const beta = 2;')).toBe(-1);
    expect(matcher.similarity('const beta = 2;', 'const beta = 2;')).toBe(1);
    expect(matcher.similarity('', '')).toBe(1);
    const drifted = matcher.similarity('const beta = 2;', 'const beta = 2; ');
    expect(drifted).toBeGreaterThan(0.8);
    expect(drifted).toBeLessThan(1);
    expect(matcher.similarity('a', 'a')).toBe(matcher.similarity('a', 'a'));
  });
});
