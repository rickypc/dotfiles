import { describe, expect, mock, test } from 'bun:test';
import type { FileSystem } from '../../../utils/filesystem.js';
import {
  appendRunLog,
  fitRunLine,
  newestRunLines,
  RUN_LOG_MAX_LINE_BYTES,
  RUN_LOG_MAX_LINES,
  runLogFolder,
  runLogPath,
} from '../../../utils/skill-manager/run-log.js';

const ROOT = '/agents';
const LOG = '/agents/.knowledge-base/throwaway-runs.log';
const fakeFileSystem = (stored: string | undefined) => {
  const exists = mock(async (_path: string) => stored !== undefined);
  const readFile = mock(async (_path: string, _encoding: BufferEncoding) => stored ?? '');
  const mkdir = mock(async (_path: string, _options: { readonly recursive: true }) => undefined);
  const writeFile = mock(async (_path: string, _text: string, _encoding: BufferEncoding) => {});
  const rm = mock(async (_path: string, _options: { readonly force: true }) => {});
  const fileSystem: FileSystem = { exists, mkdir, readFile, rm, writeFile };
  return { exists, fileSystem, mkdir, readFile, writeFile };
};
const numbered = (count: number): readonly string[] =>
  Array.from({ length: count }, (_unused, index) => `run ${index}`);
describe('run log paths', () => {
  test.each([
    ['folder', runLogFolder(ROOT), '/agents/.knowledge-base'],
    ['file', runLogPath(ROOT), LOG],
  ])('the %s path sits under the agents root', (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });
});
describe('fitRunLine', () => {
  test.each([
    ['plain text stays', 'ok 3 files', 'ok 3 files'],
    ['whitespace runs collapse', 'a \t b\n\nc', 'a b c'],
    ['edges are trimmed', '  edge  ', 'edge'],
    ['blank input is empty', ' \n\t ', ''],
    [
      'the limit itself fits',
      'x'.repeat(RUN_LOG_MAX_LINE_BYTES),
      'x'.repeat(RUN_LOG_MAX_LINE_BYTES),
    ],
    [
      'one byte over is cut',
      'x'.repeat(RUN_LOG_MAX_LINE_BYTES + 1),
      'x'.repeat(RUN_LOG_MAX_LINE_BYTES),
    ],
    ['a multi-byte character is never split', '€'.repeat(100), '€'.repeat(66)],
  ])('%s', (_name, input, expected) => {
    expect(fitRunLine(input)).toBe(expected);
  });
  test('the fitted line never exceeds the byte limit', () => {
    const bytes = new TextEncoder().encode(fitRunLine('é'.repeat(300))).length;
    expect(bytes).toBeLessThanOrEqual(RUN_LOG_MAX_LINE_BYTES);
  });
});
describe('newestRunLines', () => {
  test.each([
    ['empty text', '', []],
    ['blank lines are dropped', 'a\n\nb\n', ['a', 'b']],
    ['a short log is kept whole', numbered(3).join('\n'), numbered(3)],
  ])('%s', (_name, text, expected) => {
    expect(newestRunLines(text)).toEqual(expected);
  });
  test('a long log keeps only the newest lines, oldest first', () => {
    const kept = newestRunLines(numbered(RUN_LOG_MAX_LINES + 2).join('\n'));
    expect([kept.length, kept[0], kept.at(-1)]).toEqual([
      RUN_LOG_MAX_LINES,
      'run 2',
      `run ${RUN_LOG_MAX_LINES + 1}`,
    ]);
  });
});
describe('appendRunLog', () => {
  test('creates the folder and the file when the log is absent', async () => {
    const { fileSystem, mkdir, readFile, writeFile } = fakeFileSystem(undefined);
    await appendRunLog(fileSystem, ROOT, 'first run');
    expect([mkdir.mock.calls[0], readFile.mock.calls.length, writeFile.mock.calls[0]]).toEqual([
      ['/agents/.knowledge-base', { recursive: true }],
      0,
      [LOG, 'first run\n', 'utf8'],
    ]);
  });
  test.each([
    ['one earlier line', 'old\n', 'new', 'old\nnew\n'],
    ['no trailing newline', 'old', 'new', 'old\nnew\n'],
    ['a long line is fitted', 'old\n', `new ${'y'.repeat(400)}`, `old\nnew ${'y'.repeat(196)}\n`],
  ])('appends to an existing log with %s', async (_name, stored, line, expected) => {
    const { fileSystem, writeFile } = fakeFileSystem(stored);
    await appendRunLog(fileSystem, ROOT, line);
    expect(writeFile.mock.calls[0]).toEqual([LOG, expected, 'utf8']);
  });
  test('a full log drops its oldest line for the new one', async () => {
    const { fileSystem, writeFile } = fakeFileSystem(`${numbered(RUN_LOG_MAX_LINES).join('\n')}\n`);
    await appendRunLog(fileSystem, ROOT, 'newest');
    const written = String(writeFile.mock.calls[0]?.[1]).split('\n');
    expect([written.length, written[0], written.at(-2)]).toEqual([
      RUN_LOG_MAX_LINES + 1,
      'run 1',
      'newest',
    ]);
  });
  test('a blank line writes nothing', async () => {
    const { exists, fileSystem, mkdir, writeFile } = fakeFileSystem('old\n');
    await appendRunLog(fileSystem, ROOT, '  \n ');
    expect([
      exists.mock.calls.length,
      mkdir.mock.calls.length,
      writeFile.mock.calls.length,
    ]).toEqual([0, 0, 0]);
  });
});
