import { describe, expect, test } from 'bun:test';
import { parseLenientJson } from '../../../utils/knowledge-base/lenient-json.js';

const parse = (text: string) => parseLenientJson(text);
describe('valid JSON', () => {
  test.each([
    [
      '{"a":1,"b":[true,false,null,"x"],"c":{"d":-1.5e2}}',
      { a: 1, b: [true, false, null, 'x'], c: { d: -150 } },
    ],
    ['[]', []],
    ['{}', {}],
    ['  "text"  ', 'text'],
    ['0', 0],
    ['"\\"\\\\\\/\\b\\f\\n\\r\\t\\u0041"', '"\\/\b\f\n\r\tA'],
  ])('reads %s with no repair', (text, expected) => {
    expect(parse(text)).toEqual({ repairs: [], value: expected });
  });
  test('keeps a __proto__ key as plain data', () => {
    const value = parse('{"__proto__":{"x":1}}').value as Record<string, unknown>;
    expect(Object.keys(value)).toEqual(['__proto__']);
    expect(({} as { x?: number }).x).toBeUndefined();
  });
});
describe('repairs', () => {
  test('removes a code fence and a byte-order mark', () => {
    expect(parse('```json\n{"a":1}\n```')).toEqual({
      repairs: ['code fence removed'],
      value: { a: 1 },
    });
    expect(parse('\uFEFF{"a":1}')).toEqual({
      repairs: ['byte-order mark removed'],
      value: { a: 1 },
    });
  });
  test('escapes raw newlines, tabs and carriage returns inside strings and counts them', () => {
    const result = parse('{"body":"one\ntwo\r\n\tthree"}');
    expect(result.value).toEqual({ body: 'one\ntwo\r\n\tthree' });
    expect(result.repairs).toEqual([
      '1 raw newline inside a string fixed'.replace('1', '2'),
      '1 raw carriage return inside a string fixed',
      '1 raw tab inside a string fixed',
    ]);
  });
  test('drops a comma before a closing bracket in arrays and objects', () => {
    const result = parse('{"a":[1,2,],"b":{"c":1,},}');
    expect(result.value).toEqual({ a: [1, 2], b: { c: 1 } });
    expect(result.repairs).toEqual(['3 comma before a closing bracket fixed']);
  });
  test('leaves other characters inside a string alone', () => {
    expect(parse('{"a":"`code` $x \'q\'"}').repairs).toEqual([]);
  });
});
describe('errors say where and why', () => {
  test.each([
    ['{"a":"x" "b":1}', 'line 1, column 10: expected "," or "}" but found """'],
    ['{"a":1', 'expected "," or "}" but found the end of the text'],
    ['{a:1}', 'line 1, column 2: expected """ but found "a"'],
    ['{"a" 1}', 'expected ":" but found "1"'],
    ['{"a":}', 'expected a value but found "}"'],
    ['{"a":"never closes', 'the string never closes'],
    ['{"a":"\\x"}', '"\\x" is not a JSON escape'],
    ['{"a":"\\u12"}', 'a \\u escape needs four hex digits'],
    ['{"a":"\\', '"\\" is not a JSON escape'],
    ['[1] extra', 'unexpected "e" after the JSON value ended'],
    ['', 'expected a value but found the end of the text'],
    ['[1 2]', 'expected "," or "]" but found "2"'],
  ])('rejects %p', (text, message) => {
    expect(() => parse(text)).toThrow(message);
  });
  test('shows the line of text and counts lines', () => {
    expect(() => parse('{\n  "a": 1,\n  "b": oops\n}')).toThrow('line 3, column 8');
    expect(() => parse('{\n  "a": 1,\n  "b": oops\n}')).toThrow('"b": oops');
  });
  test('an unescaped inner quote is an error, never a guess', () => {
    expect(() => parse('{"a":"say "hi" now"}')).toThrow('expected "," or "}" but found "h"');
  });
});
