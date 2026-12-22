import { describe, expect, test } from 'bun:test';
import { command, createCommand } from '../../../scripts/skill-manager/throwaway-check.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { FileSystem } from '../../../utils/filesystem.js';
import { THROWAWAY_MESSAGES } from '../../../utils/skill-manager/throwaway-check.js';

const GOOD = [
  '// HYPOTHESIS: the log holds three lines',
  '// ATTEMPT: 2 of 3',
  '// PRIOR FAILURE: the first script found no log',
  "console.log('RESULT: 3');",
  "console.log('ERRORS: none');",
  'appendRunLog(line);',
].join('\n');
const fileSystemOf = (files: Readonly<Record<string, string>>): FileSystem => ({
  exists: async (path) => path in files,
  mkdir: async () => undefined,
  readFile: async (path) => {
    const text = files[path];
    if (text === undefined) {
      throw new Error(`no such file: ${path}`);
    }
    return text;
  },
  rm: async () => {},
  writeFile: async () => {},
});
const run = async (args: readonly string[], files: Readonly<Record<string, string>> = {}) => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => out.push(message),
  };
  const code = await runCommand(createCommand(fileSystemOf(files)), args, context);
  return { code, envelope: JSON.parse(out[0] ?? '{}') };
};
describe('throwaway-check script', () => {
  test('a complete script exits 0 with its attempt and the attempts left', async () => {
    const { code, envelope } = await run(['/tmp/a.ts'], { '/tmp/a.ts': GOOD });
    expect([code, envelope.ok, envelope.data]).toEqual([
      0,
      true,
      { attempt: 2, attemptsLeft: 1, path: '/tmp/a.ts' },
    ]);
  });
  test.each([
    ['an empty script', '', 5],
    ['a script without a result block', GOOD.replace('RESULT:', 'OUTPUT:'), 1],
  ])('%s exits 1 and lists each missing part', async (_name, source, count) => {
    const { code, envelope } = await run(['/tmp/a.ts'], { '/tmp/a.ts': source });
    expect([code, envelope.ok, envelope.diagnostics[0].split('; ').length]).toEqual([
      1,
      false,
      count,
    ]);
  });
  test('the diagnostic names the missing result block', async () => {
    const { envelope } = await run(['/tmp/a.ts'], {
      '/tmp/a.ts': GOOD.replace('RESULT:', 'OUTPUT:'),
    });
    expect(envelope.diagnostics[0]).toContain(THROWAWAY_MESSAGES.resultBlock);
  });
  test('a missing file exits 1 with the read error', async () => {
    const { code, envelope } = await run(['/tmp/none.ts']);
    expect([code, envelope.diagnostics[0]]).toEqual([1, 'no such file: /tmp/none.ts']);
  });
  test.each([
    ['no argument', []],
    ['two arguments', ['/tmp/a.ts', '/tmp/b.ts']],
  ])('%s is a usage error', async (_name, args) => {
    expect((await run(args)).code).toBe(2);
  });
  test('the default command prints its usage on --help', async () => {
    const out: string[] = [];
    const context: CliContext = {
      listDirectory: async () => [],
      readStdin: async () => '',
      setExitCode: () => undefined,
      write: (message) => out.push(message),
      writeError: (message) => out.push(message),
    };
    expect([await runCommand(command, ['--help'], context), out[0]]).toEqual([
      0,
      expect.stringContaining('throwaway-check.ts'),
    ]);
  });
  test('renders the receipt as one JSON line with --format text', async () => {
    const out: string[] = [];
    const context: CliContext = {
      listDirectory: async () => [],
      readStdin: async () => '',
      setExitCode: () => undefined,
      write: (message) => out.push(message),
      writeError: (message) => out.push(message),
    };
    await runCommand(
      createCommand(fileSystemOf({ '/tmp/a.ts': GOOD })),
      ['/tmp/a.ts', '--format', 'text'],
      context,
    );
    expect(JSON.parse(out[0] ?? '')).toEqual({ attempt: 2, attemptsLeft: 1, path: '/tmp/a.ts' });
  });
});
