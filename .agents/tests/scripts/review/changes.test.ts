/**
 * review/changes.ts behavior matrix.
 *
 * Scope: isolated-unit - the SUT stays real and the command executor, the only external boundary,
 * is a typed mock that answers each read-only command from a table.
 */
import { describe, expect, mock, test } from 'bun:test';
import { collectChanges, renderChanges } from '../../../scripts/review/changes.js';
import type { CommandResult, CommandSpec } from '../../../utils/contracts.js';
import type { CommandExecutor } from '../../../utils/process.js';

const ok = (stdout: string, code = 0): CommandResult => ({ code, stderr: '', stdout });
const executorFor = (answers: Record<string, CommandResult>) =>
  mock<CommandExecutor>(async (spec: CommandSpec) => {
    const key = spec.args.slice(0, 3).join(' ');
    return answers[key] ?? ok('');
  });
const root = '/repo';

describe('collectChanges', () => {
  test('defaults to the uncommitted work: a diff against HEAD plus each untracked file', async () => {
    const executor = executorFor({
      'diff --no-index --': ok('diff --git a/new.ts b/new.ts\n+new\n', 1),
      'diff HEAD --': ok('diff --git a/a.ts b/a.ts\n+one\n'),
      'ls-files --others --exclude-standard': ok('new.ts\n\n'),
    });
    const set = await collectChanges({ paths: [], root }, executor);
    expect(set.base).toBe('HEAD');
    expect(set.tracked).toContain('+one');
    expect(set.files).toEqual([{ diff: 'diff --git a/new.ts b/new.ts\n+new\n', path: 'new.ts' }]);
    expect(executor.mock.calls[0]?.[0]).toEqual({
      args: ['diff', 'HEAD', '--', '.'],
      command: 'git',
      cwd: root,
    });
  });
  test('a named base replaces HEAD and the paths limit the scope', async () => {
    const executor = executorFor({
      'diff abc123 --': ok('diff --git a/src/a.ts b/src/a.ts\n+x\n'),
    });
    const set = await collectChanges({ from: 'abc123', paths: ['src', 'docs'], root }, executor);
    expect(set.base).toBe('abc123');
    expect(set.files).toEqual([]);
    expect(executor.mock.calls[0]?.[0].args).toEqual(['diff', 'abc123', '--', 'src', 'docs']);
    expect(executor.mock.calls[1]?.[0].args).toEqual([
      'ls-files',
      '--others',
      '--exclude-standard',
      '--',
      'src',
      'docs',
    ]);
  });
  test('untracked files alone make a non-empty change set', async () => {
    const executor = executorFor({
      'diff --no-index --': ok('+only\n', 1),
      'ls-files --others --exclude-standard': ok('only.ts\n'),
    });
    const set = await collectChanges({ paths: [], root }, executor);
    expect(set.tracked).toBe('');
    expect(set.files).toHaveLength(1);
  });
  test('an empty change set throws so the caller asks the user', async () => {
    const empty = collectChanges({ paths: [], root }, executorFor({}));
    expect(empty).rejects.toThrow('The change set is empty');
  });
  test.each([
    [
      'the tracked diff',
      { 'diff HEAD --': { code: 128, stderr: 'not a repo', stdout: '' } },
      'git diff HEAD failed: not a repo',
    ],
    [
      'the untracked listing',
      { 'ls-files --others --exclude-standard': { code: 2, stderr: '', stdout: '' } },
      'git ls-files failed: no error text',
    ],
    [
      'an untracked diff',
      {
        'diff --no-index --': { code: 2, stderr: 'boom', stdout: '' },
        'ls-files --others --exclude-standard': ok('x.ts\n'),
      },
      'git diff of x.ts failed: boom',
    ],
  ])('a failing command stops %s', (_label, answers, message) => {
    const failing = collectChanges({ paths: [], root }, executorFor(answers));
    expect(failing).rejects.toThrow(message);
  });
});

describe('renderChanges', () => {
  test('prints a header, the tracked diff and each untracked diff', () => {
    const text = renderChanges({
      base: 'HEAD',
      files: [{ diff: '+new\n', path: 'new.ts' }],
      root,
      tracked: '+one\n',
    });
    expect(text).toBe('changes since HEAD in /repo: 1 untracked file(s)\n+one\n+new');
  });
  test('leaves out an empty tracked diff', () => {
    const text = renderChanges({ base: 'v1', files: [], root, tracked: '' });
    expect(text).toBe('changes since v1 in /repo: 0 untracked file(s)');
  });
});
