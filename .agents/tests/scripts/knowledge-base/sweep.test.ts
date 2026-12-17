import { describe, expect, mock, test } from 'bun:test';
import {
  optionalReader,
  renderGate,
  renderSweep,
  runGate,
  type SweepDependencies,
  searchAll,
} from '../../../scripts/knowledge-base/sweep.js';

const dependenciesFor = (
  result: { code: number; stderr?: string; stdout?: string },
  aidx?: string,
) => {
  const executor = mock(async (_spec: unknown) => ({
    code: result.code,
    stderr: result.stderr ?? '',
    stdout: result.stdout ?? '',
  }));
  const dependencies: SweepDependencies = {
    executor: executor as never,
    readOptional: async () => aidx,
  };
  return { dependencies, executor };
};
describe('runGate', () => {
  test('runs bun run test in the root when no gate is configured', async () => {
    const { dependencies, executor } = dependenciesFor({ code: 0, stdout: 'a\n\nb\n' });
    const data = await runGate('/root', dependencies);
    expect(executor).toHaveBeenCalledWith({
      args: ['run', 'test'],
      command: 'bun',
      cwd: '/root',
      timeoutMs: 1_800_000,
    });
    expect(data).toEqual({ command: 'bun run test', exitCode: 0, ok: true, tail: ['a', 'b'] });
  });
  test('uses the finalGate of aidx.json and reports a nonzero exit as data', async () => {
    const { dependencies, executor } = dependenciesFor(
      { code: 3, stderr: 'boom', stdout: '1' },
      JSON.stringify({ finalGate: 'make check all' }),
    );
    const data = await runGate('/root/', dependencies);
    expect(executor).toHaveBeenCalledWith(
      expect.objectContaining({ args: ['check', 'all'], command: 'make' }),
    );
    expect(data).toEqual({
      command: 'make check all',
      exitCode: 3,
      ok: false,
      tail: ['1', 'boom'],
    });
  });
  test.each([
    [JSON.stringify({})],
    [JSON.stringify({ finalGate: '  ' })],
    [JSON.stringify({ finalGate: 4 })],
  ])('falls back to the default gate for %s', async (aidx) => {
    const { dependencies } = dependenciesFor({ code: 0 }, aidx);
    expect((await runGate('/root', dependencies)).command).toBe('bun run test');
  });
  test('keeps only the last thirty lines', async () => {
    const lines = Array.from({ length: 50 }, (_, index) => `line ${index}`);
    const { dependencies } = dependenciesFor({ code: 0, stdout: lines.join('\n') });
    const data = await runGate('/root', dependencies);
    expect(data.tail).toHaveLength(30);
    expect(data.tail[0]).toBe('line 20');
  });
});
describe('searchAll', () => {
  const rows = Array.from(
    { length: 230 },
    (_, index) => `/root/dir/file${index}.ts:${index + 1}:needle ${'x'.repeat(300)}`,
  );
  test('returns compact relative lines, paged at one hundred', async () => {
    const { dependencies, executor } = dependenciesFor({ code: 0, stdout: `${rows.join('\n')}\n` });
    const first = await searchAll({ page: 1, query: 'needle', root: '/root' }, dependencies);
    expect(first.total).toBe(230);
    expect(first.pages).toBe(3);
    expect(first.lines).toHaveLength(100);
    expect(first.lines[0]?.startsWith('dir/file0.ts:1:needle')).toBe(true);
    expect(first.lines[0]?.length).toBe(160);
    const last = await searchAll({ page: 3, query: 'needle', root: '/root' }, dependencies);
    expect(last.lines).toHaveLength(30);
    expect(executor).toHaveBeenCalledWith(expect.objectContaining({ command: 'rg', cwd: '/root' }));
  });
  test('reports no match as an empty single page', async () => {
    const { dependencies } = dependenciesFor({ code: 1 });
    expect(await searchAll({ page: 1, query: 'nothing', root: '/root' }, dependencies)).toEqual({
      lines: [],
      page: 1,
      pages: 1,
      query: 'nothing',
      total: 0,
    });
  });
  test('fails on a sweep error with the reason', async () => {
    const withStderr = dependenciesFor({ code: 2, stderr: 'bad regex' });
    expect(
      searchAll({ page: 1, query: 'x', root: '/root' }, withStderr.dependencies),
    ).rejects.toThrow('The sweep failed: bad regex');
    const silent = dependenciesFor({ code: 2 });
    expect(searchAll({ page: 1, query: 'x', root: '/root' }, silent.dependencies)).rejects.toThrow(
      'The sweep failed: exit 2',
    );
  });
  test.each([[0], [1.5], [-1]])('rejects page %p', async (page) => {
    const { dependencies, executor } = dependenciesFor({ code: 0 });
    expect(searchAll({ page, query: 'x', root: '/root' }, dependencies)).rejects.toThrow(
      '--page needs a whole number',
    );
    expect(executor).not.toHaveBeenCalled();
  });
});
describe('renderers', () => {
  test('render the gate and the sweep as plain lines', () => {
    expect(renderGate({ command: 'bun run test', exitCode: 1, ok: false, tail: ['a', 'b'] })).toBe(
      ['status: failed (verify)', 'command: bun run test', 'exit: 1', 'output:', '  a', '  b'].join(
        '\n',
      ),
    );
    expect(renderSweep({ lines: ['a:1:x'], page: 1, pages: 2, query: 'x', total: 101 })).toBe(
      'status: found (search --all)\nmatches: 101 for "x" (page 1 of 2)\nresults:\n  a:1:x',
    );
    expect(renderSweep({ lines: [], page: 1, pages: 1, query: 'x', total: 0 })).toBe(
      ['status: empty (search --all)', 'matches: 0 for "x" (page 1 of 1)', 'results: none'].join(
        '\n',
      ),
    );
  });
});
describe('optionalReader', () => {
  test('reads an existing file and answers undefined for a missing one', async () => {
    const fileSystem = {
      exists: async (path: string) => path === '/a',
      mkdir: async () => undefined,
      readFile: async () => 'text',
      rm: async () => {},
      writeFile: async () => {},
    };
    const read = optionalReader(fileSystem);
    expect(await read('/a')).toBe('text');
    expect(await read('/b')).toBeUndefined();
  });
});
