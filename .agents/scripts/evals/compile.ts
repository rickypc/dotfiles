import { dirname, join } from 'node:path';
import type { CommandBody } from '../../utils/cli/declaration.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { readText, writeText } from '../../utils/filesystem.js';
import { linkedEvidencePaths } from '../../utils/skill-manager/index.js';
import type { EvalsDependencies } from './dependencies.js';
import { assertAbsolutePath, assertConfigPath } from './dependencies.js';
import { parseEvaluationCasesJsonl } from './engine/evaluation-cases.js';
import {
  evidenceSearchText,
  type MatrixCase,
  normalizedText,
  validateMatrix,
} from './engine/matrix.js';
import { readOptional } from './engine/shared.js';

export interface EvalsCompileReceipt {
  readonly assertionCount: number;
  readonly caseCount: number;
  readonly configPath: string;
  readonly evidenceBytes: number;
  readonly excludedBehaviorCaseIds: readonly string[];
  readonly linkedPaths: readonly string[];
  readonly sourcePath: string;
}

export interface EvalsCompileRequest {
  readonly casesPath: string;
  readonly outputPath: string;
  readonly sourcePath: string;
}

const PROVIDER_RELATIVE_PATH = 'scripts/evals/evidence-provider.ts';
const SUPPORTED_ASSERTION_KINDS = new Set(['forbidden-text', 'required-text']);

const assertSupportedKinds = (cases: readonly MatrixCase[]): void => {
  for (const matrixCase of cases) {
    for (const assertion of matrixCase.assertions) {
      if (!SUPPORTED_ASSERTION_KINDS.has(assertion.kind)) {
        throw new UsageError(
          `Case ${matrixCase.id} uses assertion kind ${assertion.kind}, which this lane does not compile; run it through the engine's own lane.`,
        );
      }
    }
  }
};

/** The exact string the engine's text assertions search, built by the engine's own rules. */
const evidenceTextFor = async (
  dependencies: EvalsDependencies,
  sourcePath: string,
  sourceText: string,
): Promise<{ readonly linkedPaths: readonly string[]; readonly text: string }> => {
  const linkedPaths = await linkedEvidencePaths(
    dependencies.fileSystem,
    dirname(sourcePath),
    sourceText,
  );
  const linked = await Promise.all(
    linkedPaths.map((path) => readOptional(dependencies.fileSystem, path)),
  );
  const linkedText = linked.filter((text) => text !== undefined).join('\n');
  return { linkedPaths, text: evidenceSearchText(sourceText, linkedText) };
};

const promptfooTestFor = (
  matrixCase: MatrixCase,
  evidence: string,
): Readonly<Record<string, unknown>> => ({
  assert: matrixCase.assertions.map((assertion) => ({
    type: assertion.kind === 'required-text' ? 'contains' : 'not-contains',
    value: normalizedText(assertion.expected),
  })),
  description: matrixCase.id,
  vars: { caseId: matrixCase.id, evidence, failureMode: matrixCase.failureMode },
});

/** Compiles one frozen contract matrix into a promptfoo configuration under the temp directory. */
export const compileEvalConfig = async (
  request: EvalsCompileRequest,
  dependencies: EvalsDependencies,
): Promise<EvalsCompileReceipt> => {
  assertAbsolutePath(request.sourcePath, 'source document');
  assertAbsolutePath(request.casesPath, 'case matrix');
  assertConfigPath(request.outputPath, dependencies.temporaryDirectory);
  const sourceText = await readText(dependencies.fileSystem, request.sourcePath);
  const cases = parseEvaluationCasesJsonl(
    await readText(dependencies.fileSystem, request.casesPath),
  );
  const contractCases = cases.filter((evaluationCase) => evaluationCase.kind === 'contract');
  if (contractCases.length === 0) {
    throw new UsageError(
      `The case matrix carries no contract cases: ${request.casesPath}; this lane compiles contract cases only.`,
    );
  }
  validateMatrix(contractCases);
  assertSupportedKinds(contractCases);
  const evidence = await evidenceTextFor(dependencies, request.sourcePath, sourceText);
  const config = {
    description: `agents deterministic eval: ${request.sourcePath}`,
    prompts: [{ id: 'evidence', raw: 'Return the evidence bundle verbatim.' }],
    providers: [`file://${join(dependencies.agentsRoot, PROVIDER_RELATIVE_PATH)}`],
    tests: contractCases.map((matrixCase) => promptfooTestFor(matrixCase, evidence.text)),
  };
  await writeText(
    dependencies.fileSystem,
    request.outputPath,
    `${JSON.stringify(config, null, 2)}\n`,
  );
  return {
    assertionCount: contractCases.reduce(
      (total, matrixCase) => total + matrixCase.assertions.length,
      0,
    ),
    caseCount: contractCases.length,
    configPath: request.outputPath,
    evidenceBytes: Buffer.byteLength(evidence.text, 'utf8'),
    excludedBehaviorCaseIds: cases
      .filter((evaluationCase) => evaluationCase.kind === 'behavior')
      .map((evaluationCase) => evaluationCase.id),
    linkedPaths: evidence.linkedPaths,
    sourcePath: request.sourcePath,
  };
};

export const compileBody = (dependencies: EvalsDependencies): CommandBody<unknown> => ({
  arity: [3, 3],
  positionals: '<source-document> <cases-jsonl> <output-json-path-under-os-tempdir>',
  renderText: (data) => JSON.stringify(data, null, 2),
  run: async (input) => {
    const [sourcePath = '', casesPath = '', outputPath = ''] = input.positionals;
    return compileEvalConfig({ casesPath, outputPath, sourcePath }, dependencies);
  },
  summary: 'Compile one frozen contract matrix into a promptfoo configuration.',
});
