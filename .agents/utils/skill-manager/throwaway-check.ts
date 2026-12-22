/** A throwaway script gets at most this many attempts before the hypothesis is declared wrong. */
export const MAX_THROWAWAY_ATTEMPTS = 3;
const HYPOTHESIS_HEADER = /HYPOTHESIS:[ \t]*\S/u;
const ATTEMPT_MARKER = /ATTEMPT:[ \t]*([1-3])[ \t]+of[ \t]+3\b/u;
const PRIOR_FAILURE_LINE = /PRIOR FAILURE:[ \t]*\S/u;
const RESULT_BLOCK = /RESULT:/u;
const ERROR_LIST = /ERRORS:/u;
const RUN_LOG_CALL = /appendRunLog\s*\(/u;
/** What the checker tells the author when a part is missing, one message per part. */
export const THROWAWAY_MESSAGES = {
  attemptMarker: 'attempt marker: add "ATTEMPT: <1, 2 or 3> of 3"',
  errorList: 'error list: print one line starting "ERRORS:" and write "ERRORS: none" when empty',
  hypothesisHeader:
    'hypothesis header: add "HYPOTHESIS: <what you expect and how this script tests it>"',
  priorFailure:
    'prior-failure line: attempt 2 and 3 need "PRIOR FAILURE: <what the last script showed>"',
  resultBlock: 'result block: print one line starting "RESULT:"',
  runLogCall: 'run-log call: call appendRunLog(...) once, at the end of the script',
} as const;
/** The attempt number written in the marker, or 0 when no valid marker exists. */
export const attemptOf = (source: string): number => Number(ATTEMPT_MARKER.exec(source)?.[1] ?? 0);
/**
 * Every required part the script lacks, in the order the template lists them. An empty list means
 * the script follows the template and may run.
 */
export const missingThrowawayParts = (source: string): readonly string[] => {
  const attempt = attemptOf(source);
  const checks: readonly (readonly [boolean, string])[] = [
    [HYPOTHESIS_HEADER.test(source), THROWAWAY_MESSAGES.hypothesisHeader],
    [attempt > 0, THROWAWAY_MESSAGES.attemptMarker],
    [attempt < 2 || PRIOR_FAILURE_LINE.test(source), THROWAWAY_MESSAGES.priorFailure],
    [RESULT_BLOCK.test(source), THROWAWAY_MESSAGES.resultBlock],
    [ERROR_LIST.test(source), THROWAWAY_MESSAGES.errorList],
    [RUN_LOG_CALL.test(source), THROWAWAY_MESSAGES.runLogCall],
  ];
  return checks.filter(([present]) => !present).map(([, message]) => message);
};
