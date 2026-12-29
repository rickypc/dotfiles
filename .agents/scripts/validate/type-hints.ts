/*!
 * Copyright © 2015 Richard Huang <rickypc@users.noreply.github.com>
 * All rights reserved.
 */

/**
 * Type-check beyond the compiler through the TypeScript 7 native API.
 *
 * `bun check` runs the compiler, which never prints the suggestion diagnostics. The native
 * `typescript/async` client does, so this script drives it over the same program and fails on every
 * use of an API marked `@deprecated` (TS6385-TS6387) and on the 80000-series suggestions - most
 * importantly `await` on a non-Promise value (bun-types types every matcher as `void`, so `await
 * expect(p).rejects.toThrow(...)` awaits a void and the assertion never reaches the test) and
 * `require` calls that a deferred import should replace. The `typescript/sync` client cannot run
 * under Bun: it pipes its Go child through Node-only `_handle` file descriptors, so the async
 * client is the one the gate can drive.
 *
 * Usage: run from the repository root with the repo's own TypeScript:
 *   bun run test:type:hints
 */
import { readFileSync } from 'node:fs';
import { API, type ParsedCommandLine, type Program } from 'typescript/async';

/** One suggestion the compiler never prints. */
export type HintFinding = {
  code: number;
  file: string;
  line: number;
  message: string;
};

/** First code of the range reporting a use of a `@deprecated` API. */
const DEPRECATED_LOW = 6385;

/** Last code of the range reporting a use of a `@deprecated` API. */
const DEPRECATED_HIGH = 6387;

/** Start of the language-service-only suggestion range. */
const HINT_LOW = 80000;

/** End of the language-service-only suggestion range. */
const HINT_HIGH = 80999;

/**
 * Decides whether a diagnostic code is one this gate reports.
 * @param code - The diagnostic code.
 * @returns True when the code is a deprecated-API use or an 80000-series suggestion.
 */
const isReportable = (code: number): boolean =>
  (code >= DEPRECATED_LOW && code <= DEPRECATED_HIGH) || (code >= HINT_LOW && code <= HINT_HIGH);

/** Comment marker that opts one site out of the suggestion check. */
const IGNORE = /@ts-ignore/u;

/**
 * Decides whether a suggestion's site opts out with a suppression comment.
 * @param file - The file holding the site.
 * @param line - The zero-based line the diagnostic starts on.
 * @returns True when the preceding line carries the suppression marker.
 */
const isSuppressed = (file: string, line: number): boolean => {
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    // A site without a readable file (a virtual or library file) cannot opt out.
    return false;
  }
  // The API reports suggestions without applying suppression comments, so the gate honors an
  // explicit `@ts-ignore` on the line above the site, the way `@ts-ignore` reads.
  return IGNORE.test(source.split('\n')[line - 1] ?? '');
};

/**
 * Collects the reportable suggestions the API reports for a program.
 * @param program - The program to query.
 * @param files - The project files; a suggestion reported for any other file is dropped.
 * @param root - Root directory stripped from reported paths.
 * @returns The findings, one per reported suggestion, in report order.
 */
export async function collectHints(
  program: Program,
  files: readonly string[],
  root = process.cwd(),
): Promise<HintFinding[]> {
  const project = new Set(files);
  const findings: HintFinding[] = [];
  // The whole-program query also answers for the default libraries, which are not the gate's.
  // Suggestions live only in the suggestion lane; the semantic lane carries errors, which the
  // compiler already reports, so querying both would risk double-reporting the same item.
  for (const diagnostic of (await program.getSuggestionDiagnostics()) ?? []) {
    const file = diagnostic.fileName;
    if (file === undefined || !project.has(file) || !isReportable(diagnostic.code)) {
      continue;
    }
    const line = diagnostic.startPosition?.line ?? 0;
    if (isSuppressed(file, line)) {
      continue;
    }
    findings.push({
      code: diagnostic.code,
      file: file.replace(`${root}/`, ''),
      line: line + 1,
      message: (diagnostic.text ?? '').trim(),
    });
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
  console.error('  TS6385-TS6387 deprecated API: the `@deprecated` tag names the replacement;');
  console.error('    migrate to it rather than suppressing the suggestion.');
  console.error(
    '  TS80005 require to import: a top-level SUT require becomes `await import(...)`;',
  );
  console.error(
    '    requires inside `mock.module(() => ({ ...require(...) }))` factories stay as they are.',
  );
  console.error('  TS80007 await on a non-Promise: never `await expect(p).rejects/resolves...` in');
  console.error('    tests/**; capture the reason and assert on the value.');
  return 1;
}

/**
 * Runs the suggestion check against the repository program.
 * @param root - The repository root holding tsconfig.json.
 * @returns The exit code a run should use.
 */
export async function main(root: string = process.cwd()): Promise<number> {
  const api = new API();
  try {
    let parsed: ParsedCommandLine | undefined;
    const errors: string[] = [];
    try {
      parsed = await api.parseConfigFile(`${root}/tsconfig.json`);
    } catch (cause) {
      // An unreadable or missing config never yields a program, so its message is collected here.
      errors.push(cause instanceof Error ? cause.message : String(cause));
    }
    for (const error of parsed?.errors ?? []) {
      errors.push(error.text);
    }
    if (parsed === undefined || errors.length > 0) {
      console.error(`type-hints: ${root}/tsconfig.json did not parse:`);
      for (const error of errors) {
        console.error(`  ${error}`);
      }
      return 1;
    }
    const program = await api.createProgram(parsed.fileNames, parsed.options);
    return reportHints(
      await collectHints(program, parsed.fileNames, root),
      parsed.fileNames.length,
    );
  } finally {
    // The API holds memory on the Go side; it must be released, not left to the garbage collector.
    await api.close();
  }
}

/**
 * Runs the check and exits the process with its code.
 * @param root - The repository root holding tsconfig.json.
 */
export async function cli(root: string = process.cwd()): Promise<void> {
  process.exit(await main(root));
}
