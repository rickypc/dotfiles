import { afterEach, describe, expect, mock, test } from 'bun:test';
import ts from 'typescript';

// The system under test imports exactly one module - `typescript` - so that module is the only
// boundary: it is fully doubled below, together with the console and `process.exit`. Nothing
// here touches the disk, a real language service, or a subprocess; the wiring of the gate
// command itself is proven by the real `test:type` run rather than by spawning it.

let configDiagnostics: readonly string[] = [];
let fileLines: Map<string, number>;
let parsed: ts.ParsedCommandLine | undefined;
let sources: Map<string, string>;
let suggestions: Map<string, ts.Diagnostic[]>;
let withOffsets = true;

const error = mock((_message: string) => {});
const exit = mock((_code?: number | string | null) => undefined as never);
const log = mock((_message: string) => {});
const realError = console.error;
const realExit = process.exit;
const realLog = console.log;

const finding = (code: number): ts.Diagnostic =>
  ({ category: ts.DiagnosticCategory.Suggestion, code, messageText: 'boom', start: 2 }) as never;

const programOf = (files: readonly string[]): ts.ParsedCommandLine =>
  ({ errors: [], fileNames: [...files], options: {} }) as ts.ParsedCommandLine;

/**
 * Resets the module double to its empty state.
 */
const resetState = (): void => {
  configDiagnostics = [];
  fileLines = new Map();
  parsed = undefined;
  sources = new Map();
  suggestions = new Map();
  withOffsets = true;
  error.mockClear();
  exit.mockClear();
  log.mockClear();
};

resetState();

/**
 * Doubles the language service.
 * @param host - The host to drive, when the service is built inside the system under test.
 * @returns A service answering suggestions from the test state.
 */
const serviceFor = (host?: ts.LanguageServiceHost): ts.LanguageService => {
  // When a host is supplied it is driven the way the real language service drives one, so the
  // host lines and both snapshot-cache branches of `createService` run.
  if (host) {
    host.getCompilationSettings();
    host.getCurrentDirectory();
    host.getDefaultLibFileName(host.getCompilationSettings());
    for (const name of host.getScriptFileNames()) {
      host.fileExists(name);
      host.directoryExists?.(name);
      host.getDirectories?.(name);
      host.readDirectory?.(name, [], undefined);
      host.readFile(name);
      host.getScriptVersion(name);
      host.getScriptSnapshot(name);
      host.getScriptSnapshot(name);
    }
  }
  const service = {
    getSuggestionDiagnostics: mock((file: string) => suggestions.get(file) ?? []),
  };
  if (!withOffsets) {
    return service as unknown as ts.LanguageService;
  }
  return {
    ...service,
    toLineColumnOffset: mock((file: string, position: number) => ({
      character: position,
      line: fileLines.get(file) ?? 0,
    })),
  } as unknown as ts.LanguageService;
};

mock.module('typescript', () => ({
  default: {
    ...ts,
    createDocumentRegistry: mock(() => ({})),
    createLanguageService: mock(serviceFor),
    flattenDiagnosticMessageText: (message: string) => message,
    getDefaultLibFileName: mock(() => 'lib.d.ts'),
    getDefaultLibFilePath: mock(() => 'lib.d.ts'),
    getParsedCommandLineOfConfigFile: mock(
      (_path: string, _options: unknown, host: ts.ParseConfigFileHost) => {
        for (const message of configDiagnostics) {
          host.onUnRecoverableConfigFileDiagnostic?.({ messageText: message } as ts.Diagnostic);
        }
        return parsed;
      },
    ),
    sys: {
      ...ts.sys,
      directoryExists: mock(() => true),
      fileExists: mock(() => true),
      getDirectories: mock(() => []),
      readDirectory: mock(() => []),
      readFile: mock((file: string) => sources.get(file)),
    },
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
  test('fails on an await-on-a-non-Promise suggestion', () => {
    const file = '/repo/scripts/x.ts';
    suggestions = new Map([[file, [finding(80007)]]]);
    fileLines = new Map([[file, 4]]);

    expect(collectHints(serviceFor(), [file], '/repo')).toEqual([
      { code: 80007, file: 'scripts/x.ts', line: 4, message: 'boom' },
    ]);
  });

  test('reports the async-function suggestion since only files opt out', () => {
    const file = '/repo/scripts/index.ts';
    suggestions = new Map([[file, [finding(80006)]]]);

    expect(collectHints(serviceFor(), [file], '/repo')).toEqual([
      { code: 80006, file: 'scripts/index.ts', line: 0, message: 'boom' },
    ]);
  });

  test('ignores diagnostics outside the suggestion range', () => {
    const file = `${process.cwd()}/scripts/index.ts`;
    suggestions = new Map([[file, [finding(2304)]]]);

    // No explicit root: the collector strips the working directory by default.
    expect(collectHints(serviceFor(), [file])).toEqual([]);
  });

  test('falls back to line one when the service has no offsets', () => {
    const file = '/repo/scripts/index.ts';
    suggestions = new Map([[file, [finding(80007)]]]);
    withOffsets = false;

    expect(collectHints(serviceFor(), [file], '/repo')).toEqual([
      { code: 80007, file: 'scripts/index.ts', line: 1, message: 'boom' },
    ]);
  });

  test('skips a site suppressed by a ts-ignore comment', () => {
    const file = '/repo/scripts/example.ts';
    suggestions = new Map([[file, [finding(80005)]]]);
    fileLines = new Map([[file, 1]]);
    sources = new Map([[file, '// @ts-ignore\nconst path = require("node:path");\n']]);

    expect(collectHints(serviceFor(), [file], '/repo')).toEqual([]);
  });

  test('ignores a site whose preceding line has no marker', () => {
    const file = '/repo/scripts/example.ts';
    suggestions = new Map([[file, [finding(80005)]]]);
    fileLines = new Map([[file, 1]]);
    sources = new Map([[file, 'const path = require("node:path");\n']]);

    expect(collectHints(serviceFor(), [file], '/repo')).toEqual([
      { code: 80005, file: 'scripts/example.ts', line: 1, message: 'boom' },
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
  });
});

describe('scripts.type-hints.cli', () => {
  test('exits the process with the check code', () => {
    parsed = programOf(['/fixture/a.ts']);
    console.log = log;
    process.exit = exit;

    cli('/fixture');

    expect(exit).toHaveBeenCalledWith(0);
  });
});

describe('scripts.type-hints.main', () => {
  test('returns zero for a program with no suggestion diagnostics', () => {
    parsed = programOf(['/fixture/a.ts']);
    console.log = log;

    expect(main('/fixture')).toBe(0);
    expect(log).toHaveBeenCalledWith('type-hints: passed - 1 file(s) checked.');
  });

  test('returns zero for the repository program itself', () => {
    // No argument: the default root is the repository, so this is the gate check itself.
    parsed = programOf(['/repo/scripts/x.ts', '/repo/utils/y.ts']);
    console.log = log;

    expect(main()).toBe(0);
    expect(log).toHaveBeenCalledWith('type-hints: passed - 2 file(s) checked.');
  });

  test('returns one and reports an await-on-a-void site', () => {
    const file = '/fixture/fixture.ts';
    parsed = programOf([file]);
    suggestions = new Map([[file, [finding(80007)]]]);
    fileLines = new Map([[file, 5]]);
    console.error = error;

    expect(main('/fixture')).toBe(1);
    expect(error.mock.calls[1][0]).toContain('fixture.ts:5 TS80007');
  });

  test('fails loudly when tsconfig.json does not parse', () => {
    configDiagnostics = ['boom'];
    console.error = error;

    expect(main('/fixture')).toBe(1);
    expect(error.mock.calls.flat().join('\n')).toContain('tsconfig.json did not parse');
  });

  test('fails loudly when the parsed program reports errors', () => {
    parsed = {
      errors: [{ messageText: 'bad option' } as ts.Diagnostic],
      fileNames: [],
      options: {},
    } as unknown as ts.ParsedCommandLine;
    console.error = error;

    expect(main('/fixture')).toBe(1);
    expect(error.mock.calls.flat().join('\n')).toContain('tsconfig.json did not parse');
  });

  test('fails loudly when tsconfig.json is missing', () => {
    // The real parser reports a missing config through the unrecoverable diagnostic, so the
    // double does the same while yielding no program.
    configDiagnostics = ['File not found'];
    parsed = undefined;
    console.error = error;

    expect(main('/fixture')).toBe(1);
    expect(error.mock.calls.flat().join('\n')).toContain('tsconfig.json did not parse');
  });
});
