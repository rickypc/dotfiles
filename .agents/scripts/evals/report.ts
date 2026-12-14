import type { CommandBody } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { readText } from '../../utils/filesystem.js';
import type { EvalsDependencies } from './dependencies.js';
import { assertTemporaryPath, isRecord } from './dependencies.js';

export interface EvalsReportFailure {
  readonly assertion: string;
  readonly caseId: string;
  readonly kind: string;
  readonly reason: string;
  readonly value: string;
}

export interface EvalsReportReceipt {
  readonly caseCount: number;
  readonly failures: readonly EvalsReportFailure[];
  readonly passedCount: number;
}

export interface EvalsReportRequest {
  readonly resultsPath: string;
}

const caseIdOf = (row: Record<string, unknown>): string => {
  const vars = isRecord(row.vars) ? row.vars : {};
  if (typeof vars.caseId === 'string' && vars.caseId !== '') {
    return vars.caseId;
  }
  const testCase = isRecord(row.testCase) ? row.testCase : {};
  if (typeof testCase.description === 'string' && testCase.description !== '') {
    return testCase.description;
  }
  throw new UsageError('A promptfoo result row carries no case identifier.');
};

const componentResultsOf = (row: Record<string, unknown>): readonly Record<string, unknown>[] => {
  const gradingResult = isRecord(row.gradingResult) ? row.gradingResult : {};
  const components = gradingResult.componentResults;
  return Array.isArray(components) ? components.filter(isRecord) : [];
};

const failureFor = (
  caseId: string,
  component: Record<string, unknown>,
  index: number,
): EvalsReportFailure => {
  const assertion = isRecord(component.assertion) ? component.assertion : {};
  const kind = typeof assertion.type === 'string' ? assertion.type : 'unknown';
  return {
    assertion: `${caseId}:${kind}:${index + 1}`,
    caseId,
    kind,
    reason: typeof component.reason === 'string' ? component.reason : '',
    value: typeof assertion.value === 'string' ? assertion.value : '',
  };
};

const rowsOf = (parsed: unknown): readonly Record<string, unknown>[] => {
  const results = isRecord(parsed) ? parsed.results : undefined;
  const rows = isRecord(results) ? results.results : undefined;
  return Array.isArray(rows) ? rows.filter(isRecord) : [];
};

/** Maps a promptfoo result file back to our case identifiers and assertion names. */
export const reportEvalResults = async (
  request: EvalsReportRequest,
  dependencies: EvalsDependencies,
): Promise<EvalsReportReceipt> => {
  assertTemporaryPath(request.resultsPath, dependencies.temporaryDirectory, 'results path');
  if (!(await dependencies.fileSystem.exists(request.resultsPath))) {
    throw new CliError(`The results file does not exist: ${request.resultsPath}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readText(dependencies.fileSystem, request.resultsPath));
  } catch {
    throw new UsageError(`The results file is not valid JSON: ${request.resultsPath}`);
  }
  const rows = rowsOf(parsed);
  if (rows.length === 0) {
    throw new UsageError(`The results file carries no rows: ${request.resultsPath}`);
  }
  // Every row is attributable before any failure is mapped: a row without a case id is a
  // malformed result file, not a silent pass.
  const failures = rows.flatMap((row) => {
    const caseId = caseIdOf(row);
    return row.success === true
      ? []
      : componentResultsOf(row).map((component, index) => failureFor(caseId, component, index));
  });
  return {
    caseCount: rows.length,
    failures,
    passedCount: rows.filter((row) => row.success === true).length,
  };
};

export const reportBody = (dependencies: EvalsDependencies): CommandBody<unknown> => ({
  arity: [1, 1],
  positionals: '<results-json-path-under-os-tempdir>',
  renderText: (data) => JSON.stringify(data, null, 2),
  run: async (input) => {
    const request: EvalsReportRequest = { resultsPath: input.positionals[0] ?? '' };
    const receipt = await reportEvalResults(request, dependencies);
    if (receipt.failures.length > 0) {
      throw new CliError(
        `The eval run failed ${receipt.failures.length} assertion(s).`,
        1,
        receipt,
      );
    }
    return receipt;
  },
  summary: 'Map one promptfoo result file back to our case identifiers and assertion names.',
});
