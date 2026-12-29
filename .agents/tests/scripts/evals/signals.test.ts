import { describe, expect, test } from 'bun:test';
import {
  estimateDocumentTokens,
  signalsOf,
  skillConfig,
  unansweredRows,
} from '../../../scripts/evals/signals.js';

const runtime = {
  hostPath: '/h',
  instances: 2,
  kvPerToken: 1,
  providerPath: '/p.ts',
  runtimeEntry: '/e.ts',
  weightsBytes: 1,
};
describe('skillConfig', () => {
  test('lists the held-out trigger tests then every comprehension test under one provider', () => {
    const config = skillConfig({
      answersDirectory: '/t',
      catalog: [{ description: 'd', name: 'demo' }],
      comprehensionInstructions: 'Answer.',
      probeSets: [
        {
          document: 'doc',
          queries: [{ expected: 'A', id: 'train-01', query: 'q', split: 'train' }],
          setPath: 's.json',
          sourcePath: 'skills/demo/SKILL.md',
        },
      ],
      routerInstructions: 'Pick.',
      runtime,
      skill: 'demo',
      triggerQueries: [
        { id: 'train-01', query: 'a', should_trigger: true },
        { id: 'validation-01', query: 'b', should_trigger: true },
        { id: 'validation-02', query: 'c', should_trigger: false },
      ],
    });
    expect(config.tests.map((test) => (test as { description: string }).description)).toEqual([
      'trigger/demo/validation-01',
      'trigger/demo/validation-02',
      'comprehension/demo/0/train-01',
    ]);
    expect(config.providers).toHaveLength(1);
    expect(config.evaluateOptions).toEqual({ maxConcurrency: 2 });
  });
  test('a train split lists the train trigger tests only and no comprehension tests', () => {
    const config = skillConfig({
      answersDirectory: '/t',
      catalog: [{ description: 'd', name: 'demo' }],
      comprehensionInstructions: 'Answer.',
      probeSets: [
        {
          document: 'doc',
          queries: [{ expected: 'A', id: 'train-01', query: 'q', split: 'train' }],
          setPath: 's.json',
          sourcePath: 'skills/demo/SKILL.md',
        },
      ],
      routerInstructions: 'Pick.',
      runtime,
      skill: 'demo',
      split: 'train',
      triggerQueries: [
        { id: 'train-01', query: 'a', should_trigger: true },
        { id: 'validation-01', query: 'b', should_trigger: true },
      ],
    });
    expect(config.tests.map((test) => (test as { description: string }).description)).toEqual([
      'trigger/demo/train-01',
    ]);
  });
});
describe('signalsOf', () => {
  const row = (description: string, success: boolean) => ({ success, testCase: { description } });
  test('totals each lane and estimates tokens from the document', () => {
    const signals = signalsOf(
      [
        row('trigger/demo/validation-01', true),
        row('trigger/demo/validation-02', false),
        row('comprehension/demo/0/train-01', true),
        row('comprehension/demo/0/train-02', true),
        row('comprehension/demo/1/train-01', false),
      ],
      'x'.repeat(40),
    );
    expect(signals).toEqual({
      comprehension: { passed: 2, total: 3 },
      tokens: 10,
      trigger: { passed: 1, total: 2 },
    });
    expect(estimateDocumentTokens('abcde')).toBe(2);
  });
});

describe('unansweredRows', () => {
  const answered = {
    response: { output: 'B' },
    success: false,
    testCase: { description: 'comprehension/x/a' },
  };
  test('treats a wrong answer as a result, not as a missing answer', () => {
    expect(unansweredRows([answered])).toEqual([]);
  });
  test('treats promptfoo assertion text on a real reply as a result, not a missing answer', () => {
    expect(
      unansweredRows([
        {
          error: 'Expected output to contain ""answer":"A""',
          response: { output: '{"answer":"B","query_id":"c","run":1}' },
          success: false,
          testCase: { description: 'comprehension/x/b' },
        },
      ]),
    ).toEqual([]);
  });
  test('names the reason for each row the reader never answered', () => {
    expect(
      unansweredRows([
        answered,
        { error: 'socket closed', success: false, testCase: { description: 'a' } },
        { response: { error: 'too-long' }, success: false, testCase: { description: 'b' } },
        { response: { output: '' }, success: false, testCase: { description: 'c' } },
        { error: '', success: false, testCase: { description: 'd' } },
      ]),
    ).toEqual([
      { description: 'a', reason: 'socket closed' },
      { description: 'b', reason: 'too-long' },
      { description: 'c', reason: 'the reply was empty' },
      { description: 'd', reason: 'the reply was empty' },
    ]);
  });
});
