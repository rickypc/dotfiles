/**
 * The three signals of one skill, from one promptfoo run: the held-out trigger rate, the
 * comprehension rate and the token count of the skill document. `skillTests` builds the tests of
 * both reader lanes in one list so one host serves the whole measurement; `signalsOf` totals the
 * result rows back into the shape `check` and `train` compare.
 */
import type { Signals } from './check.js';
import { type ComprehensionTest, comprehensionTests, type ProbeSet } from './comprehension.js';
import {
  type CatalogEntry,
  type ReaderRuntime,
  type TriggerQuery,
  triggerConfig,
} from './trigger.js';
export interface ResultRow {
  /** A provider or transport error promptfoo recorded for the row. */
  readonly error?: string;
  readonly response?: { readonly error?: string; readonly output?: string };
  readonly success: boolean;
  readonly testCase: { readonly description: string };
}
export interface SkillTestsRequest {
  readonly answersDirectory: string;
  readonly catalog: readonly CatalogEntry[];
  readonly comprehensionInstructions: string;
  readonly probeSets: readonly ProbeSet[];
  readonly routerInstructions: string;
  readonly runtime: ReaderRuntime;
  readonly skill: string;
  /** `train` runs the train trigger queries only, to guide a description rewrite. */
  readonly split?: 'train' | 'validation';
  readonly triggerQueries: readonly TriggerQuery[];
}
export const estimateDocumentTokens = (text: string): number => Math.ceil(text.length / 4);
/**
 * The text that says why a row has no answer, or undefined when the reader answered it.
 *
 * Promptfoo writes a failed assertion into the row's `error`, beside a provider or host failure,
 * so the reply decides: a non-empty reply is an answer the run scored, right or wrong. Only a
 * failed row with no reply at all is a broken run.
 */
const missingAnswer = (row: ResultRow): string | undefined => {
  const output = row.response?.output;
  if (typeof output === 'string' && output.trim() !== '') {
    return undefined;
  }
  const reason = row.error ?? row.response?.error;
  return reason === undefined || reason === '' ? 'the reply was empty' : reason;
};
/** Totals the result rows of a skill measurement into its three signals. */
export const signalsOf = (rows: readonly ResultRow[], documentText: string): Signals => {
  const rate = (prefix: string) => {
    const own = rows.filter((row) => row.testCase.description.startsWith(prefix));
    return { passed: own.filter((row) => row.success).length, total: own.length };
  };
  return {
    comprehension: rate('comprehension/'),
    tokens: estimateDocumentTokens(documentText),
    trigger: rate('trigger/'),
  };
};

/** The promptfoo config of one skill: held-out trigger tests and every comprehension test, one host. */
export const skillConfig = (request: SkillTestsRequest) => {
  const split = request.split ?? 'validation';
  const heldOut = request.triggerQueries.filter((query) => query.id.startsWith(split));
  const base = triggerConfig(
    {
      answersDirectory: request.answersDirectory,
      catalog: request.catalog,
      instructions: request.routerInstructions,
      runtime: request.runtime,
      skill: request.skill,
    },
    heldOut,
  );
  const trigger = base.tests.map((test) => ({
    ...test,
    description: `trigger/${request.skill}/${test.description}`,
  }));
  const comprehension: readonly ComprehensionTest[] =
    split === 'train'
      ? []
      : comprehensionTests(request.skill, request.probeSets, {
          answersDirectory: request.answersDirectory,
          instructions: request.comprehensionInstructions,
        });
  return { ...base, tests: [...trigger, ...comprehension] };
};
/**
 * Rows the reader never answered: a provider error, a host failure or an empty reply. A wrong
 * answer is a result, but a missing answer is a broken run, and scoring it as a failed probe would
 * pass a host crash off as a skill that got worse.
 */
export const unansweredRows = (
  rows: readonly ResultRow[],
): readonly { readonly description: string; readonly reason: string }[] =>
  rows.flatMap((row) => {
    const reason = missingAnswer(row);
    return reason === undefined ? [] : [{ description: row.testCase.description, reason }];
  });
