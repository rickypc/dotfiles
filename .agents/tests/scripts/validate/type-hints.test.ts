import { afterEach, describe, expect, mock, test } from 'bun:test';
import * as realFs from 'node:fs';
import type { Diagnostic, ParsedCommandLine, Program } from 'typescript/async';

// The system under test imports exactly two modules - `typescript/async` and `node:fs` - so those
// modules are the only boundaries: they are fully doubled below, together with the console and
// `process.exit`. Nothing here touches the disk, a real compiler client, or a subprocess; the
// wiring of the gate command itself is proven by the real `test:type` run rather than by spawning
// it.

let configThrows = false;
let parsed: ParsedCommandLine | undefined;
let sources: Map<string, string>;
let suggestions: readonly Diagnostic[] | null;
let closeCount = 0;

const error = mock((_message: string) => {});
const exit = mock((_code?: number | string | null) => undefined as never);
const log = mock((_message: string) => {});
const realError = console.error;
const realExit = process.exit;
const realLog = console.log;

/** One suggestion at the given zero-based line, or without a position when the line is omitted. */
const finding = (code: number, file?: string, line?: number): Diagnostic =>
  ({
    category: 2,
    code,
    ...(file === undefined ? {} : { fileName: file }),
    ...(line === undefined ? {} : { startPosition: { character: 2, line } }),
    text: 'boom',
  }) as Diagnostic;

/** A program double answering the whole-program suggestion query from the test state. */
const programFor = (): Program =>
  ({ getSuggestionDiagnostics: async () => suggestions }) as unknown as Program;

const programOf = (files: readonly string[]): ParsedCommandLine =>
  ({ errors: [], fileNames: [...files], options: {} }) as unknown as ParsedCommandLine;

/**
 * Resets the module double to its empty state.
 */
const resetState = (): void => {
  configThrows = false;
  parsed = undefined;
  sources = new Map();
  suggestions = [];
  closeCount = 0;
  error.mockClear();
  exit.mockClear();
  log.mockClear();
};

resetState();

/**
 * Doubles the compiler client. Each `new API()` builds fresh methods, so a test can assert on the
 * lifecycle through the module-level counters the methods update.
 */
class FakeApi {
  parseConfigFile = mock(async (): Promise<ParsedCommandLine> => {
    if (configThrows) {
      // The real client rejects when the config file cannot be read.
      throw new Error('api: client error: could not read file "/fixture/tsconfig.json"');
    }
    return parsed as ParsedCommandLine;
  });
  createProgram = mock(
    async (): Promise<Program> =>
      ({
        getSuggestionDiagnostics: mock(async () => suggestions),
      }) as unknown as Program,
  );
  close = mock(async (): Promise<void> => {
    closeCount += 1;
  });
}

mock.module('typescript/async', () => ({ API: FakeApi }));

mock.module('node:fs', () => ({
  ...realFs,
  readFileSync: (path: unknown): string => {
    const source = sources.get(String(path));
    if (source === undefined) {
      // The real reader throws for a file that is not on disk, which the system under test catches.
      throw new Error(`ENOENT: no fixture for ${String(path)}`);
    }
    return source;
  },
}));

const { cli, collectHints, main, reportHints } = await import(
  '../../../scripts/validate/type-hints.js'
);

afterEach(() => {
  console.error = realError;
  console.log = realLog;
  process.exit = realExit;
  resetState();
});

describe('scripts.type-hints.collectHints', () => {
  test('fails on an await-on-a-non-Promise suggestion', async () => {
    const file = '/repo/scripts/x.ts';
    suggestions = [finding(80007, file, 4)];
    sources = new Map([[file, 'const x = 1;\nconst y = 2;\n']]);

    expect(await collectHints(programFor(), [file], '/repo')).toEqual([
      { code: 80007, file: 'scripts/x.ts', line: 5, message: 'boom' },
    ]);
  });

  test.each([6385, 6386, 6387])(
    'reports the deprecated-API suggestion TS%d the compiler never prints',
    async (code) => {
      const file = '/repo/scripts/sweep.property.test.ts';
      suggestions = [finding(code, file, 28)];

      expect(await collectHints(programFor(), [file], '/repo')).toEqual([
        { code, file: 'scripts/sweep.property.test.ts', line: 29, message: 'boom' },
      ]);
    },
  );

  test('drops suggestions the API reports for files outside the program', async () => {
    const file = '/repo/scripts/x.ts';
    suggestions = [finding(6385, '/repo/node_modules/typescript/lib/lib.dom.d.ts', 1)];

    expect(await collectHints(programFor(), [file], '/repo')).toEqual([]);
  });

  test('drops a diagnostic without a file name', async () => {
    const file = '/repo/scripts/x.ts';
    suggestions = [finding(6385)];

    expect(await collectHints(programFor(), [file], '/repo')).toEqual([]);
  });

  test('ignores diagnostics outside the reportable ranges', async () => {
    const file = '/repo/scripts/index.ts';
    suggestions = [finding(2304, file, 0)];

    expect(await collectHints(programFor(), [file], '/repo')).toEqual([]);
  });

  test('skips a site suppressed by a ts-ignore comment', async () => {
    const file = '/repo/scripts/example.ts';
    suggestions = [finding(80005, file, 1)];
    sources = new Map([[file, '// @ts-ignore\nconst path = require("node:path");\n']]);

    expect(await collectHints(programFor(), [file], '/repo')).toEqual([]);
  });

  test('ignores a site whose preceding line has no marker', async () => {
    const file = '/repo/scripts/example.ts';
    suggestions = [finding(80005, file, 1)];
    sources = new Map([[file, 'const a = 1;\nconst path = require("node:path");\n']]);

    expect(await collectHints(programFor(), [file], '/repo')).toEqual([
      { code: 80005, file: 'scripts/example.ts', line: 2, message: 'boom' },
    ]);
  });

  test('reports an unpositioned site without a readable source at line one', async () => {
    const file = '/repo/scripts/virtual.ts';
    suggestions = [finding(80007, file)];

    // No fixture source: the reader throws, the site has no position, and the finding still lands.
    expect(await collectHints(programFor(), [file], '/repo')).toEqual([
      { code: 80007, file: 'scripts/virtual.ts', line: 1, message: 'boom' },
    ]);
  });

  test('treats an empty suggestion answer as no findings', async () => {
    const file = '/repo/scripts/x.ts';
    suggestions = null;

    expect(await collectHints(programFor(), [file], '/repo')).toEqual([]);
  });

  test('strips the working directory when no root is given', async () => {
    const file = `${process.cwd()}/scripts/index.ts`;
    suggestions = [finding(80007, file, 0)];

    expect(await collectHints(programFor(), [file])).toEqual([
      { code: 80007, file: 'scripts/index.ts', line: 1, message: 'boom' },
    ]);
  });
});

describe('scripts.type-hints.reportHints', () => {
  test('returns zero and logs a pass when nothing was found', () => {
    console.log = log;

    expect(reportHints([], 12)).toBe(0);
    expect(log).toHaveBeenCalledWith('type-hints: passed - 12 file(s) checked.');
  });

  test('returns one and prints each finding with its code and location', () => {
    console.error = error;

    expect(
      reportHints(
        [{ code: 80007, file: 'scripts/x.ts', line: 4, message: 'await has no effect' }],
        12,
      ),
    ).toBe(1);
    expect(error.mock.calls[0][0]).toContain('1 language-service diagnostic(s)');
    expect(error.mock.calls[1][0]).toContain('scripts/x.ts:4 TS80007 await has no effect');
    expect(error.mock.calls.flat().join('\n')).toContain('TS6385-TS6387 deprecated API');
  });
});

describe('scripts.type-hints.cli', () => {
  test('exits the process with the check code', async () => {
    parsed = programOf(['/fixture/a.ts']);
    console.log = log;
    process.exit = exit;

    await cli('/fixture');

    expect(exit).toHaveBeenCalledWith(0);
    expect(closeCount).toBe(1);
  });
});

describe('scripts.type-hints.main', () => {
  test('returns zero for a program with no suggestion diagnostics', async () => {
    parsed = programOf(['/fixture/a.ts']);
    console.log = log;

    expect(await main('/fixture')).toBe(0);
    expect(log).toHaveBeenCalledWith('type-hints: passed - 1 file(s) checked.');
    expect(closeCount).toBe(1);
  });

  test('returns zero for the repository program itself', async () => {
    // No argument: the default root is the repository, so this is the gate check itself.
    parsed = programOf(['/repo/scripts/x.ts', '/repo/utils/y.ts']);
    console.log = log;

    expect(await main()).toBe(0);
    expect(log).toHaveBeenCalledWith('type-hints: passed - 2 file(s) checked.');
  });

  test('returns one and reports an await-on-a-void site', async () => {
    const file = '/fixture/fixture.ts';
    parsed = programOf([file]);
    suggestions = [finding(80007, file, 5)];
    console.error = error;

    expect(await main('/fixture')).toBe(1);
    expect(error.mock.calls[1][0]).toContain('fixture.ts:6 TS80007');
    expect(closeCount).toBe(1);
  });

  test('fails loudly when tsconfig.json is missing', async () => {
    // The real client rejects when the config file cannot be read, so the double does the same.
    configThrows = true;
    console.error = error;

    expect(await main('/fixture')).toBe(1);
    const printed = error.mock.calls.flat().join('\n');
    expect(printed).toContain('tsconfig.json did not parse');
    expect(printed).toContain('could not read file');
    // The client is released even when the config never parsed.
    expect(closeCount).toBe(1);
  });

  test('fails loudly when the parsed program reports errors', async () => {
    parsed = {
      errors: [{ code: 6046, text: 'bad option' } as Diagnostic],
      fileNames: [],
      options: {},
    } as unknown as ParsedCommandLine;
    console.error = error;

    expect(await main('/fixture')).toBe(1);
    const printed = error.mock.calls.flat().join('\n');
    expect(printed).toContain('tsconfig.json did not parse');
    expect(printed).toContain('bad option');
  });
});
