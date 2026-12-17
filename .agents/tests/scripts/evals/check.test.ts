import { describe, expect, mock, test } from 'bun:test';
import {
  baselinePathFor,
  checkBody,
  checkSkill,
  compareSignals,
  parseSignals,
  renderCheck,
  type Signals,
} from '../../../scripts/evals/check.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const BASE: Signals = {
  comprehension: { passed: 9, total: 10 },
  tokens: 1000,
  trigger: { passed: 9, total: 10 },
};
const filesFor = (current: Signals): Record<string, string> => ({
  '/agents/corpus/skills/demo/baseline.json': JSON.stringify(BASE),
  '/now.json': JSON.stringify(current),
});
describe('parseSignals', () => {
  test('reads a complete signals file', () => {
    expect(parseSignals(JSON.stringify(BASE), 'f')).toEqual(BASE);
  });
  test.each([
    ['missing tokens', { ...BASE, tokens: undefined }, 'tokens needs a positive whole number'],
    ['zero tokens', { ...BASE, tokens: 0 }, 'tokens needs a positive whole number'],
    [
      'a fractional rate',
      { ...BASE, trigger: { passed: 1.5, total: 2 } },
      'trigger needs whole numbers',
    ],
    [
      'an empty rate',
      { ...BASE, comprehension: { passed: 0, total: 0 } },
      'comprehension needs whole numbers',
    ],
    [
      'passed above total',
      { ...BASE, trigger: { passed: 3, total: 2 } },
      'trigger needs whole numbers',
    ],
    ['a missing rate', { ...BASE, trigger: undefined }, 'trigger needs whole numbers'],
  ])('rejects %s', (_label, value, message) => {
    expect(() => parseSignals(JSON.stringify(value), 'f')).toThrow(message);
  });
  test('rejects a null document', () => {
    expect(() => parseSignals('null', 'f')).toThrow('tokens needs a positive whole number');
  });
});
describe('compareSignals', () => {
  test('accepts an equal measurement', () => {
    expect(compareSignals(BASE, BASE)).toEqual([]);
  });
  test('accepts a better rate, a better comprehension and fewer tokens', () => {
    expect(
      compareSignals(BASE, {
        comprehension: { passed: 10, total: 10 },
        tokens: 900,
        trigger: { passed: 10, total: 10 },
      }),
    ).toEqual([]);
  });
  test('compares rates across different totals without rounding', () => {
    expect(compareSignals(BASE, { ...BASE, trigger: { passed: 18, total: 20 } })).toEqual([]);
  });
  test('fails a trigger rate under the floor even when the baseline is no better', () => {
    const low = { ...BASE, trigger: { passed: 22, total: 26 } };
    expect(compareSignals(low, low)).toEqual([
      'trigger rate 22/26 is below the 85% floor; rewrite the description so the skill triggers when it should',
    ]);
    expect(compareSignals(low, { ...low, trigger: { passed: 23, total: 26 } })).toEqual([]);
  });
  test('names each worse signal', () => {
    expect(
      compareSignals(BASE, {
        comprehension: { passed: 8, total: 10 },
        tokens: 1001,
        trigger: { passed: 7, total: 10 },
      }),
    ).toEqual([
      'trigger rate dropped from 9/10 to 7/10',
      'trigger rate 7/10 is below the 85% floor; rewrite the description so the skill triggers when it should',
      'comprehension rate dropped from 9/10 to 8/10',
      'tokens grew from 1000 to 1001',
    ]);
  });
});
describe('checkSkill', () => {
  const request = { agentsRoot: '/agents', currentPath: '/now.json', skill: 'demo' };
  test('reports ok when nothing regressed', async () => {
    const data = await checkSkill(request, fileSystemFor(filesFor(BASE)));
    expect(data).toEqual({
      baselinePath: baselinePathFor('/agents', 'demo'),
      currentPath: '/now.json',
      ok: true,
      regressions: [],
      skill: 'demo',
    });
  });
  test('reports the regressions of a worse measurement', async () => {
    const data = await checkSkill(request, fileSystemFor(filesFor({ ...BASE, tokens: 2000 })));
    expect(data.ok).toBe(false);
    expect(data.regressions).toEqual(['tokens grew from 1000 to 2000']);
  });
  test('rejects a name that is not a skill directory', async () => {
    expect(checkSkill({ ...request, skill: '../x' }, fileSystemFor({}))).rejects.toThrow(
      'is not a skill directory name',
    );
  });
  test('propagates a missing baseline', async () => {
    expect(checkSkill(request, fileSystemFor({ '/now.json': '{}' }))).rejects.toThrow(
      'no file /agents/corpus/skills/demo/baseline.json',
    );
  });
});
describe('renderCheck and checkBody', () => {
  const dependencies = (current: Signals) => ({
    agentsRoot: '/agents',
    fileSystem: fileSystemFor(filesFor(current)),
  });
  const context = {} as never;
  const input = (values: Record<string, unknown>, agentsRoot?: string) =>
    ({ agentsRoot, positionals: ['demo'], values }) as never;
  test('renders both outcomes in one line', () => {
    expect(
      renderCheck({
        baselinePath: 'b',
        currentPath: 'c',
        ok: true,
        regressions: [],
        skill: 'demo',
      }),
    ).toBe('check demo: not worse than its baseline.');
    expect(
      renderCheck({
        baselinePath: 'b',
        currentPath: 'c',
        ok: false,
        regressions: ['x', 'y'],
        skill: 'demo',
      }),
    ).toBe('check demo: worse than its baseline - x; y.');
  });
  test('exits clean for an equal measurement', async () => {
    const body = checkBody(dependencies(BASE));
    const data = await body.run(input({ current: '/now.json' }), context);
    expect(data.ok).toBe(true);
  });
  test('uses the agents root the caller passes', async () => {
    const body = checkBody({ agentsRoot: '/elsewhere', fileSystem: fileSystemFor(filesFor(BASE)) });
    const data = await body.run(input({ current: '/now.json' }, '/agents'), context);
    expect(data.baselinePath).toBe('/agents/corpus/skills/demo/baseline.json');
  });
  test('fails with the regression list for a worse measurement', async () => {
    const body = checkBody(dependencies({ ...BASE, tokens: 5000 }));
    expect(body.run(input({ current: '/now.json' }), context)).rejects.toThrow(
      'check demo: worse than its baseline - tokens grew from 1000 to 5000.',
    );
  });
  test.each([[{}], [{ current: 'relative.json' }]])(
    'requires an absolute --current path: %p',
    async (values) => {
      expect(checkBody(dependencies(BASE)).run(input(values), context)).rejects.toThrow(
        'check needs --current <absolute-measurement-path>.',
      );
    },
  );
  test('treats a missing skill argument as an invalid name', async () => {
    const body = checkBody(dependencies(BASE));
    expect(
      body.run({ positionals: [], values: { current: '/now.json' } } as never, context),
    ).rejects.toThrow('is not a skill directory name');
  });
});

const fileSystemFor = (files: Record<string, string>): FileSystem => ({
  exists: async () => true,
  mkdir: async () => undefined,
  readFile: mock(async (path: string, _encoding: BufferEncoding) => {
    const text = files[path];
    if (text === undefined) {
      throw new Error(`no file ${path}`);
    }
    return text;
  }),
  rm: async () => {},
  writeFile: async () => {},
});
