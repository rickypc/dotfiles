import { describe, expect, test } from 'bun:test';
import {
  attemptOf,
  MAX_THROWAWAY_ATTEMPTS,
  missingThrowawayParts,
  THROWAWAY_MESSAGES,
} from '../../../utils/skill-manager/throwaway-check.js';

const part = {
  attempt: (n: number) => `// ATTEMPT: ${n} of 3`,
  errors: "console.log('ERRORS: none');",
  hypothesis: '// HYPOTHESIS: the log holds three lines; count them',
  prior: '// PRIOR FAILURE: the first script found no log file',
  result: "console.log('RESULT: 3 lines');",
  runLog: 'appendRunLog(line);',
};
const script = (...parts: readonly string[]): string => parts.join('\n');
const FIRST = script(part.hypothesis, part.attempt(1), part.result, part.errors, part.runLog);
describe('missingThrowawayParts', () => {
  test.each([
    ['a first attempt with every part', FIRST, []],
    [
      'a second attempt with its prior failure',
      script(part.hypothesis, part.attempt(2), part.prior, part.result, part.errors, part.runLog),
      [],
    ],
    [
      'no hypothesis header',
      script(part.attempt(1), part.result, part.errors, part.runLog),
      [THROWAWAY_MESSAGES.hypothesisHeader],
    ],
    [
      'an empty hypothesis header',
      script('// HYPOTHESIS:', part.attempt(1), part.result, part.errors, part.runLog),
      [THROWAWAY_MESSAGES.hypothesisHeader],
    ],
    [
      'no attempt marker',
      script(part.hypothesis, part.result, part.errors, part.runLog),
      [THROWAWAY_MESSAGES.attemptMarker],
    ],
    [
      'a fourth attempt',
      script(part.hypothesis, '// ATTEMPT: 4 of 3', part.result, part.errors, part.runLog),
      [THROWAWAY_MESSAGES.attemptMarker],
    ],
    [
      'a second attempt with no prior failure',
      script(part.hypothesis, part.attempt(2), part.result, part.errors, part.runLog),
      [THROWAWAY_MESSAGES.priorFailure],
    ],
    [
      'a third attempt with an empty prior failure',
      script(
        part.hypothesis,
        part.attempt(3),
        '// PRIOR FAILURE:',
        part.result,
        part.errors,
        part.runLog,
      ),
      [THROWAWAY_MESSAGES.priorFailure],
    ],
    [
      'no result block',
      script(part.hypothesis, part.attempt(1), part.errors, part.runLog),
      [THROWAWAY_MESSAGES.resultBlock],
    ],
    [
      'no error list',
      script(part.hypothesis, part.attempt(1), part.result, part.runLog),
      [THROWAWAY_MESSAGES.errorList],
    ],
    [
      'no run-log call',
      script(part.hypothesis, part.attempt(1), part.result, part.errors),
      [THROWAWAY_MESSAGES.runLogCall],
    ],
    [
      'an empty script',
      '',
      [
        THROWAWAY_MESSAGES.hypothesisHeader,
        THROWAWAY_MESSAGES.attemptMarker,
        THROWAWAY_MESSAGES.resultBlock,
        THROWAWAY_MESSAGES.errorList,
        THROWAWAY_MESSAGES.runLogCall,
      ],
    ],
  ])('%s', (_name, source, expected) => {
    expect(missingThrowawayParts(source)).toEqual(expected);
  });
});
describe('attemptOf', () => {
  test.each([
    ['attempt one', '// ATTEMPT: 1 of 3', 1],
    ['attempt three with extra spaces', '// ATTEMPT:   3   of   3', 3],
    ['a marker that names five attempts', '// ATTEMPT: 1 of 5', 0],
    ['a zero attempt', '// ATTEMPT: 0 of 3', 0],
    ['no marker', 'nothing here', 0],
  ])('%s', (_name, source, expected) => {
    expect(attemptOf(source)).toBe(expected);
  });
  test('the attempt cap is three', () => {
    expect(MAX_THROWAWAY_ATTEMPTS).toBe(3);
  });
});
