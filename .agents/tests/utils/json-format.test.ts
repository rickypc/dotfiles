import { describe, expect, test } from 'bun:test';
import { formatJson } from '../../utils/json-format.js';

describe('formatJson', () => {
  test('keeps objects expanded and short scalar arrays on one line', () => {
    expect(formatJson({ a: [1, 'x'], b: {}, c: [], d: { e: null } })).toBe(
      [
        '{',
        '  "a": [1, "x"],',
        '  "b": {},',
        '  "c": [],',
        '  "d": {',
        '    "e": null',
        '  }',
        '}',
        '',
      ].join('\n'),
    );
  });

  test('expands a scalar array that does not fit the line width', () => {
    const long = Array.from({ length: 12 }, (_, index) => `value-number-${index}`);
    const text = formatJson({ list: long });
    expect(text).toContain('"list": [\n    "value-number-0",');
  });

  test('expands arrays of objects', () => {
    expect(formatJson([{ a: 1 }])).toBe('[\n  {\n    "a": 1\n  }\n]\n');
  });
});
