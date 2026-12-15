import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realPath from 'node:path';
import realMatter from 'gray-matter';
import * as realAtoms from '../../../../scripts/evals/engine/atom/index.js';
import * as realGate from '../../../../scripts/evals/gate/index.js';
import * as realOkf from '../../../../utils/okf.js';

// Real implementations are registered so no divergent double leaks into other same-process files.
mock.module('node:crypto', () => realCrypto);
mock.module('./instruction-gate.js', () => realGate);
mock.module('node:path', () => realPath);
mock.module('gray-matter', () => ({ default: realMatter }));
mock.module('../utils/okf.js', () => realOkf);
mock.module('../utils/quality-engine/atoms.js', () => realAtoms);

const { policyContext, policyProblems } = await import('../../../../scripts/evals/gate/policy.js');

const measurement = (passed: string[], failed: string[], valid = 2) => ({
  trainFailed: failed,
  trainPassed: passed,
  validationPassed: valid,
  validationTotal: 3,
});

test('policyProblems keeps core probes, bounds swaps, and protects held-out counts', () => {
  const baseline = { trainPassed: ['a', 'b', 'c'], validationPassed: 2 };
  const core = ['a'];
  expect(policyProblems(measurement(['a', 'b', 'c'], []), baseline, core, undefined)).toEqual({
    problems: [],
    swapped: false,
  });
  expect(policyProblems(measurement(['b', 'c'], ['a']), baseline, core, 'x').problems).toEqual([
    'Core train probe a passed at baseline and now fails.',
  ]);
  expect(
    policyProblems(measurement(['a', 'c'], ['b']), baseline, core, undefined).problems,
  ).toEqual([
    'Non-core train probe b passed at baseline and now fails; a swap needs --allow-swap <reason>.',
  ]);
  expect(policyProblems(measurement(['a', 'c'], ['b']), baseline, core, 'x').problems).toEqual([
    'A swap must not lose more than it gains: 1 lost against 0 gained.',
  ]);
  expect(policyProblems(measurement(['a', 'c', 'd'], ['b']), baseline, core, 'x')).toEqual({
    problems: [],
    swapped: true,
  });
  expect(
    policyProblems(measurement(['a', 'b', 'c'], [], 1), baseline, core, undefined).problems,
  ).toEqual(['Held-out validation fell from 2 to 1 passing probes.']);
});

const doc = 'skills/demo/SKILL.md';
const target = {
  document: doc,
  receiptPath: 'corpus/skills/demo/receipts/SKILL.json',
  setPath: 'corpus/skills/demo/comprehension/SKILL.json',
};
const atomMap = (sensitivity: unknown[]): string =>
  [
    '---',
    'type: atom-map',
    'title: t',
    'description: d',
    'tags: [atoms]',
    'schemaVersion: 1',
    `source: ${doc}`,
    'atoms: []',
    `sensitivity: ${JSON.stringify(sensitivity)}`,
    '---',
    'body',
  ].join('\n');

const world = (files: Record<string, string> = {}) => {
  const store = new Map(
    Object.entries({ '/r/corpus/skills/demo/atoms/SKILL.md': atomMap([]), ...files }),
  );
  const deps = {
    agentsRoot: '/r',
    readText: async (file: string) => store.get(file),
  };
  return { deps, store };
};

test('outside the global root there is no core and nothing is blocked', async () => {
  const { deps } = world();
  expect(await policyContext(deps, target, false)).toEqual({ blocked: undefined, core: undefined });
});

test('reads the core from the calibrated probes', async () => {
  const sensitivity = [
    { mutantsFlipped: 1, mutantsTried: 2, probeId: 'p1' },
    { mutantsFlipped: 0, mutantsTried: 2, probeId: 'p2' },
  ];
  const { deps } = world({ '/r/corpus/skills/demo/atoms/SKILL.md': atomMap(sensitivity) });
  expect(await policyContext(deps, target, true)).toEqual({ blocked: undefined, core: ['p1'] });
});

test.each([
  ['no atom map', undefined],
  ['an unreadable atom map', 'not frontmatter'],
])('a document with %s is blocked', async (_name, map) => {
  const { deps, store } = world();
  store.delete('/r/corpus/skills/demo/atoms/SKILL.md');
  if (map !== undefined) {
    store.set('/r/corpus/skills/demo/atoms/SKILL.md', map);
  }
  const context = await policyContext(deps, target, true);
  expect(context.blocked).toContain('no readable atom map at corpus/skills/demo/atoms/SKILL.md');
  expect(context.core).toBeUndefined();
});
