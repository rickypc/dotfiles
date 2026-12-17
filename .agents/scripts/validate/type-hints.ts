/*!
 * Copyright © 2015 Richard Huang <rickypc@users.noreply.github.com>
 * All rights reserved.
 */

/**
 * Type-check with the language service, not just the compiler.
 *
 * `bun check` runs the TypeScript compiler, which never prints the 80000-series suggestion
 * diagnostics. Editors run the language service instead, so they surface things the gate cannot
 * see - most importantly `await` on a non-Promise value (bun-types types every matcher as `void`,
 * so `await expect(p).rejects.toThrow(...)` awaits a void and the assertion never reaches the test)
 * and `require` calls that a deferred import should replace. This script drives the same language
 * service over the same program and fails on any 80000-series diagnostic, so those mistakes become
 * gate failures instead of editor-only noise.
 *
 * Usage: run from the repository root with the repo's own TypeScript:
 *   bun run test:type:hints
 */
import ts from 'typescript';

/** One language-service suggestion the compiler never prints. */
export type HintFinding = {
  code: number;
  file: string;
  line: number;
  message: string;
};

/** Start of the language-service-only suggestion range. */
const HINT_LOW = 80000;

/** End of the language-service-only suggestion range. */
const HINT_HIGH = 80999;

/**
 * Builds the language service for a tsconfig program.
 * @param root - The repository root holding tsconfig.json.
 * @returns The config parse errors, the program files, and the service.
 */
function createService(root: string): {
  errors: readonly string[];
  files: readonly string[];
  service: ts.LanguageService | undefined;
} {
  const errors: string[] = [];
  const parsed = ts.getParsedCommandLineOfConfigFile(
    `${root}/tsconfig.json`,
    {},
    {
      ...ts.sys,
      // An unreadable or missing config never yields a program, so its message is collected here.
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        errors.push(ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
      },
    },
  ) as ts.ParsedCommandLine | undefined;
  if (!parsed) {
    return { errors, files: [], service: undefined };
  }
  const registry = ts.createDocumentRegistry();
  const snapshots = new Map<string, ts.IScriptSnapshot | undefined>();
  const service = ts.createLanguageService(
    {
      directoryExists: ts.sys.directoryExists,
      fileExists: ts.sys.fileExists,
      getCompilationSettings: () => parsed.options,
      getCurrentDirectory: () => root,
      getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
      getDirectories: ts.sys.getDirectories,
      getScriptFileNames: () => parsed.fileNames,
      getScriptSnapshot: (name) => {
        if (!snapshots.has(name)) {
          // A parsed program only lists files that exist on disk.
          snapshots.set(name, ts.ScriptSnapshot.fromString(ts.sys.readFile(name) as string));
        }
        return snapshots.get(name);
      },
      getScriptVersion: () => '1',
      readDirectory: ts.sys.readDirectory,
      readFile: ts.sys.readFile,
    },
    registry,
  );
  for (const error of parsed.errors ?? []) {
    errors.push(ts.flattenDiagnosticMessageText(error.messageText, ' '));
  }
  return { errors, files: parsed.fileNames, service };
}

/**
 * Decides whether a diagnostic is a reportable suggestion.
 * @param diagnostic - The diagnostic to classify.
 * @returns True when the diagnostic is a 80000-series suggestion outside the opt-ins.
 */
const isReportable = (diagnostic: ts.Diagnostic): boolean =>
  diagnostic.code >= HINT_LOW && diagnostic.code <= HINT_HIGH;

/** Comment marker that opts one site out of the suggestion check. */
const IGNORE = /@ts-ignore/u;

/**
 * Decides whether a suggestion's site opts out with a suppression comment.
 * @param file - The file holding the site.
 * @param line - The zero-based line the diagnostic starts on.
 * @returns True when the preceding line carries the suppression marker.
 */
const isSuppressed = (file: string, line: number): boolean => {
  const source = ts.sys.readFile(file);
  if (source === undefined) {
    return false;
  }
  // The language service reports suggestions without applying suppression comments, so the gate
  // honors an explicit `@ts-ignore` on the line above the site, the way `@ts-ignore` reads.
  return IGNORE.test(source.split('\n')[line - 1] ?? '');
};

/**
 * Collects the reportable suggestions the language service reports for one file.
 * @param service - The language service to query.
 * @param file - The file to query it for.
 * @param root - Root directory stripped from the reported path.
 * @returns The findings for the file, one per reported suggestion, in query order.
 */
const hintsForFile = (service: ts.LanguageService, file: string, root: string): HintFinding[] => {
  const relative = file.replace(`${root}/`, '');
  const findings: HintFinding[] = [];
  // Suggestions live only in the suggestion lane; the semantic lane carries errors, which the
  // compiler already reports, so querying both would risk double-reporting the same item.
  for (const diagnostic of service.getSuggestionDiagnostics(file)) {
    if (!isReportable(diagnostic)) {
      continue;
    }
    const position = service.toLineColumnOffset?.(file, diagnostic.start ?? 0);
    if (position !== undefined && isSuppressed(file, position.line)) {
      continue;
    }
    findings.push({
      code: diagnostic.code,
      file: relative,
      line: position?.line ?? 1,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').trim(),
    });
  }
  return findings;
};

/**
 * Collects every 80000-series suggestion the language service reports for a program.
 * @param service - The language service to query.
 * @param files - The program files to query it for.
 * @param root - Root directory stripped from reported paths.
 * @returns The findings, one per reported suggestion, in query order.
 */
export function collectHints(
  service: ts.LanguageService,
  files: readonly string[],
  root = process.cwd(),
): HintFinding[] {
  const findings: HintFinding[] = [];
  for (const file of files) {
    findings.push(...hintsForFile(service, file, root));
  }
  return findings;
}

/**
 * Reports findings and returns the exit code a run should use.
 * @param findings - The collected hints.
 * @param filesChecked - How many program files were queried.
 * @returns 1 when anything was found, otherwise 0.
 */
export function reportHints(findings: readonly HintFinding[], filesChecked: number): number {
  if (findings.length === 0) {
    console.log(`type-hints: passed - ${filesChecked} file(s) checked.`);
    return 0;
  }
  console.error(
    `type-hints: ${findings.length} language-service diagnostic(s) the compiler never prints:`,
  );
  for (const finding of findings) {
    console.error(`  ${finding.file}:${finding.line} TS${finding.code} ${finding.message}`);
  }
  console.error('');
  console.error('Common causes and fixes:');
  console.error('  TS80007 await on a non-Promise: never `await expect(p).rejects/resolves...` in');
  console.error('    tests/**; capture the reason and assert on the value.');
  console.error(
    '  TS80005 require to import: a top-level SUT require becomes `await import(...)`;',
  );
  console.error(
    '    requires inside `mock.module(() => ({ ...require(...) }))` factories stay as they are.',
  );
  return 1;
}

/**
 * Runs the suggestion check against the repository program.
 * @param root - The repository root holding tsconfig.json.
 * @returns The exit code a run should use.
 */
export function main(root: string = process.cwd()): number {
  const { errors, files, service } = createService(root);
  if (errors.length > 0) {
    console.error(`type-hints: ${root}/tsconfig.json did not parse:`);
    for (const error of errors) {
      console.error(`  ${error}`);
    }
    return 1;
  }
  return reportHints(collectHints(service as ts.LanguageService, files, root), files.length);
}

/**
 * Runs the check and exits the process with its code.
 * @param root - The repository root holding tsconfig.json.
 */
export function cli(root: string = process.cwd()): void {
  process.exit(main(root));
}
