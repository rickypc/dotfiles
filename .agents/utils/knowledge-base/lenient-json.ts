/**
 * A JSON reader that fixes the slips a model makes when it writes JSON by hand, and says exactly
 * where it cannot. Only repairs that cannot change the meaning are made: a code fence around the
 * text, a byte-order mark, a raw newline, tab or carriage return inside a string, and a comma before
 * a closing bracket. Anything else, such as an unescaped quote inside a string, is an error with its
 * line, its column and the line of text, because guessing there could write the wrong value.
 */
export interface LenientJson {
  readonly repairs: readonly string[];
  readonly value: unknown;
}
const FENCE = /^\s*```[a-zA-Z]*\s*\n([\s\S]*?)\n\s*```\s*$/u;
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u;
const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '/': '/',
  '\\': '\\',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};
const REPAIRED_CONTROLS: Readonly<Record<string, string>> = {
  '\n': 'newline',
  '\r': 'carriage return',
  '\t': 'tab',
};
class Reader {
  readonly repairs = new Map<string, number>();
  position = 0;
  constructor(readonly text: string) {}
  fail(message: string): never {
    const before = this.text.slice(0, this.position);
    const line = before.split('\n').length;
    const column = this.position - before.lastIndexOf('\n');
    const shown = (this.text.split('\n')[line - 1] ?? '').slice(0, 120);
    throw new Error(`JSON error at line ${line}, column ${column}: ${message}\n  ${shown}`);
  }
  repair(kind: string): void {
    this.repairs.set(kind, (this.repairs.get(kind) ?? 0) + 1);
  }
  skipSpace(): void {
    while (/\s/u.test(this.text[this.position] ?? '')) {
      this.position += 1;
    }
  }
  expect(character: string): void {
    this.skipSpace();
    if (this.text[this.position] !== character) {
      this.fail(`expected "${character}" but found ${this.describeNext()}`);
    }
    this.position += 1;
  }
  describeNext(): string {
    const next = this.text[this.position];
    return next === undefined ? 'the end of the text' : `"${next}"`;
  }
  string(): string {
    this.expect('"');
    let result = '';
    for (;;) {
      const character = this.text[this.position];
      if (character === undefined) {
        this.fail(
          'the string never closes; check for an unescaped quote earlier or a missing closing quote',
        );
      }
      this.position += 1;
      if (character === '"') {
        return result;
      }
      result += character === '\\' ? this.escape() : this.plain(character);
    }
  }
  plain(character: string): string {
    const kind = REPAIRED_CONTROLS[character];
    if (kind !== undefined) {
      this.repair(`raw ${kind} inside a string`);
    }
    return character;
  }
  escape(): string {
    const code = this.text[this.position];
    this.position += 1;
    if (code === 'u') {
      const hex = this.text.slice(this.position, this.position + 4);
      if (!/^[0-9a-fA-F]{4}$/u.test(hex)) {
        this.fail('a \\u escape needs four hex digits');
      }
      this.position += 4;
      return String.fromCharCode(Number.parseInt(hex, 16));
    }
    const simple = code === undefined ? undefined : SIMPLE_ESCAPES[code];
    if (simple === undefined) {
      this.position -= 1;
      this.fail(`"\\${code ?? ''}" is not a JSON escape; write a backslash as \\\\`);
    }
    return simple;
  }
  value(): unknown {
    this.skipSpace();
    const next = this.text[this.position];
    if (next === '{') {
      return this.object();
    }
    if (next === '[') {
      return this.array();
    }
    if (next === '"') {
      return this.string();
    }
    return this.literal();
  }
  literal(): unknown {
    const rest = this.text.slice(this.position);
    for (const [word, value] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (rest.startsWith(word)) {
        this.position += word.length;
        return value;
      }
    }
    const number = NUMBER.exec(rest)?.[0];
    if (number === undefined) {
      return this.fail(`expected a value but found ${this.describeNext()}`);
    }
    this.position += number.length;
    return Number(number);
  }
  closes(closer: string): boolean {
    this.skipSpace();
    if (this.text[this.position] !== closer) {
      return false;
    }
    this.position += 1;
    return true;
  }
  separator(closer: string): boolean {
    this.skipSpace();
    if (this.text[this.position] === ',') {
      this.position += 1;
      if (this.closes(closer)) {
        this.repair('comma before a closing bracket');
        return false;
      }
      return true;
    }
    if (this.text[this.position] === closer) {
      this.position += 1;
      return false;
    }
    return this.fail(`expected "," or "${closer}" but found ${this.describeNext()}`);
  }
  array(): unknown[] {
    this.expect('[');
    const items: unknown[] = [];
    if (this.closes(']')) {
      return items;
    }
    do {
      items.push(this.value());
    } while (this.separator(']'));
    return items;
  }
  object(): Record<string, unknown> {
    this.expect('{');
    const entries: Record<string, unknown> = {};
    if (this.closes('}')) {
      return entries;
    }
    do {
      this.skipSpace();
      const key = this.string();
      this.expect(':');
      Object.defineProperty(entries, key, {
        configurable: true,
        enumerable: true,
        value: this.value(),
        writable: true,
      });
    } while (this.separator('}'));
    return entries;
  }
}
/** Parses text that should be JSON, repairing only meaning-preserving slips and reporting them. */
export const parseLenientJson = (input: string): LenientJson => {
  const fenced = FENCE.exec(input);
  const text = (fenced?.[1] ?? input).replace(/^\uFEFF/u, '');
  const reader = new Reader(text);
  const value = reader.value();
  reader.skipSpace();
  if (reader.position < text.length) {
    reader.fail(`unexpected ${reader.describeNext()} after the JSON value ended`);
  }
  const repairs = [
    ...(fenced === null ? [] : ['code fence removed']),
    ...(input.startsWith('\uFEFF') ? ['byte-order mark removed'] : []),
    ...[...reader.repairs].map(([kind, count]) => `${count} ${kind} fixed`),
  ];
  return { repairs, value };
};
