import { afterAll, describe, expect, mock, test } from 'bun:test';

import * as grayMatter from 'gray-matter';

// The parser is the one external boundary of this module: the real parser is captured
// before the registration so the double can delegate to it, and the double also supplies
// a nullish `data` the real parser never emits.
const realParser = grayMatter.default;

const NULL_DATA_MARKER = 'gray-matter-null-data';

const matterDouble = mock((text: string) =>
  text === NULL_DATA_MARKER ? { ...realParser('body'), data: null } : realParser(text),
);

mock.module('gray-matter', () => ({ default: matterDouble }));

const { INSTRUCTION_LINE_WIDTH, staticMetricsOf, staticMetricsTotals } = await import(
  '../../../utils/quality-engine/static-metrics.js'
);

afterAll(() => {
  mock.module('gray-matter', () => ({ default: realParser }));
});

describe('staticMetricsOf', () => {
  test('measures characters, bytes, and estimated tokens for plain prose', () => {
    expect(staticMetricsOf('line one\nline two')).toEqual({
      bytes: 17,
      characters: 17,
      cjkCharacters: 0,
      cjkRatio: 0,
      descriptionLength: null,
      estimatedTokens: 5,
      fenceBlocks: 0,
      links: 0,
      overWidthLines: 0,
    });
  });

  test('counts CJK characters and their ratio against the character count', () => {
    expect(staticMetricsOf('你好世界')).toMatchObject({
      bytes: 12,
      characters: 4,
      cjkCharacters: 4,
      cjkRatio: 1,
      estimatedTokens: 1,
    });
  });

  test('counts a surrogate pair as one character and four bytes', () => {
    expect(staticMetricsOf('\u{1F600}')).toMatchObject({
      bytes: 4,
      characters: 1,
      estimatedTokens: 1,
    });
  });

  test('measures empty text without dividing by zero', () => {
    expect(staticMetricsOf('')).toMatchObject({
      bytes: 0,
      characters: 0,
      cjkCharacters: 0,
      cjkRatio: 0,
      estimatedTokens: 0,
    });
  });

  test('counts whole fence blocks and half of an unbalanced fence count', () => {
    expect(staticMetricsOf('```\na\n```\n```\nb\n```').fenceBlocks).toBe(2);
    expect(staticMetricsOf('```\n```\n```').fenceBlocks).toBe(1.5);
  });

  test('counts markdown links', () => {
    expect(staticMetricsOf('[one](a.md) and [two](b.md)').links).toBe(2);
  });

  test('counts only the lines wider than the instruction reflow band', () => {
    const prose = [
      `${'x'.repeat(INSTRUCTION_LINE_WIDTH)}`,
      'x'.repeat(INSTRUCTION_LINE_WIDTH + 1),
    ].join('\n');

    expect(staticMetricsOf(prose).overWidthLines).toBe(1);
  });

  test('exposes the reflow band width as a constant', () => {
    expect(INSTRUCTION_LINE_WIDTH).toBe(100);
  });

  test('reads the trimmed description length from frontmatter', () => {
    expect(
      staticMetricsOf('---\ndescription:   three words here   \n---\nbody').descriptionLength,
    ).toBe(16);
  });

  test('reports a null description length when no string description is present', () => {
    expect(staticMetricsOf('---\ndescription: 42\n---\nbody').descriptionLength).toBeNull();
    expect(staticMetricsOf('# heading only').descriptionLength).toBeNull();
  });

  test('reports a null description length when the parser returns no data object', () => {
    expect(staticMetricsOf(NULL_DATA_MARKER).descriptionLength).toBeNull();
    expect(matterDouble).toHaveBeenCalledWith(NULL_DATA_MARKER);
  });
});

describe('staticMetricsTotals', () => {
  test('sums every numeric metric and omits the ratio and description fields', () => {
    const totals = staticMetricsTotals([
      staticMetricsOf('line one\n```\nfence\n```'),
      staticMetricsOf('你好[a](b.md)'),
    ]);

    expect(totals).toEqual({
      bytes: 37,
      characters: 33,
      cjkCharacters: 2,
      estimatedTokens: 9,
      fenceBlocks: 1,
      links: 1,
      overWidthLines: 0,
    });
    expect(Object.keys(totals)).not.toContain('cjkRatio');
    expect(Object.keys(totals)).not.toContain('descriptionLength');
  });

  test('returns zero totals for an empty metric list', () => {
    expect(staticMetricsTotals([])).toEqual({
      bytes: 0,
      characters: 0,
      cjkCharacters: 0,
      estimatedTokens: 0,
      fenceBlocks: 0,
      links: 0,
      overWidthLines: 0,
    });
  });
});

describe('descriptionLengthOf resilience', () => {
  test('returns null when the frontmatter is not valid YAML', () => {
    const text = [
      '---',
      'name: broken',
      'description: Local-LLM hardware paragraph task - use when: drafting the hardware-cost',
      '---',
      '',
      'Body.',
    ].join('\n');
    expect(staticMetricsOf(text).descriptionLength).toBeNull();
  });

  test('returns null when the frontmatter carries no object', () => {
    expect(staticMetricsOf('---\n~\n---\n\nBody.').descriptionLength).toBeNull();
  });

  test('returns null when the frontmatter has no description key', () => {
    expect(staticMetricsOf('---\nname: x\n---\n\nBody.').descriptionLength).toBeNull();
  });

  test('measures a string description', () => {
    expect(staticMetricsOf('---\ndescription: hello\n---\n\nBody.').descriptionLength).toBe(5);
  });

  test('returns null when the description is not a string', () => {
    expect(
      staticMetricsOf('---\ndescription:\n  nested: true\n---\n\nBody.').descriptionLength,
    ).toBeNull();
  });

  test('still measures the rest of a document with unparseable frontmatter', () => {
    const text = ['---', 'name: broken', 'description: a - b:', '---', '', 'Body text.'].join('\n');
    const metrics = staticMetricsOf(text);
    expect(metrics.characters).toBe([...text].length);
    expect(metrics.descriptionLength).toBeNull();
  });
});
