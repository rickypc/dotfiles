import { describe, expect, test } from 'bun:test';
import {
  catalogDocument,
  parseQueries,
  type TriggerBuildRequest,
  type TriggerQuery,
  triggerConfig,
} from '../../../scripts/evals/trigger.js';

const CATALOG = [
  { description: 'finds things', name: 'knowledge-base' },
  { description: 'plans things', name: 'aidp' },
];
const QUERIES: readonly TriggerQuery[] = [
  { id: 'train-01', query: 'Where is retry logic?', should_trigger: true },
  { id: 'train-02', query: 'Write a plan.', should_trigger: false },
];
const REQUEST: TriggerBuildRequest = {
  answersDirectory: '/tmp/answers',
  catalog: CATALOG,
  instructions: 'Pick one.',
  outputPath: '/tmp/out.json',
  queriesPath: '/q.json',
  runtime: {
    hostPath: '/host.sock',
    instances: 3,
    kvPerToken: 20,
    providerPath: '/provider.ts',
    runtimeEntry: '/entry.ts',
    weightsBytes: 100,
  },
  skill: 'knowledge-base',
};
describe('catalogDocument', () => {
  test('lists each skill name with its description', () => {
    expect(catalogDocument(CATALOG)).toBe(
      'Skill catalog:\n- knowledge-base: finds things\n- aidp: plans things',
    );
  });
});
describe('parseQueries', () => {
  test('leaves out a retired query', () => {
    const retired = {
      id: 'train-09',
      query: 'Old one.',
      retired: 'duplicate',
      should_trigger: true,
    };
    expect(parseQueries(JSON.stringify({ queries: [...QUERIES, retired] }))).toEqual(QUERIES);
  });
  test('reads the queries array of a trigger file', () => {
    expect(parseQueries(JSON.stringify({ queries: QUERIES }))).toEqual(QUERIES);
  });
});
describe('triggerConfig', () => {
  const config = triggerConfig(REQUEST, QUERIES);
  test('points the provider at the host with the instance count', () => {
    expect(config.providers).toEqual([
      {
        config: {
          hostPath: '/host.sock',
          instances: 3,
          kvPerToken: 20,
          runtimeEntry: '/entry.ts',
          weightsBytes: 100,
        },
        id: 'file:///provider.ts',
      },
    ]);
    expect(config.prompts).toEqual(['{{query}}']);
  });
  test('sets promptfoo concurrency to the instance ceiling and nothing lower', () => {
    expect(config.evaluateOptions).toEqual({ maxConcurrency: 3 });
  });
  test('asserts the pick with a built-in type that follows should_trigger', () => {
    expect(config.tests.map((entry) => entry.assert)).toEqual([
      [{ type: 'contains', value: '"skill_name":"knowledge-base"' }],
      [{ type: 'not-contains', value: '"skill_name":"knowledge-base"' }],
    ]);
  });
  test('gives each test its own bundle and answers file', () => {
    const [first] = config.tests;
    expect(first?.vars.answersPath).toBe('/tmp/answers/train-01.answers.json');
    expect(first?.vars.bundle).toEqual({
      document: catalogDocument(CATALOG),
      instructions: 'Pick one.',
      names: ['knowledge-base', 'aidp'],
      prompts: [{ query: 'Where is retry logic?', query_id: 'train-01', run: 1 }],
    });
    expect(first?.description).toBe('train-01');
  });
});
