/**
 * content-writer-finish.test.ts - the closeout checks, measured through the loom lanes.
 *
 * The lanes stay real (they are the shared measurement surface the finish script exists to reuse),
 * the filesystem is injected so no test writes to the working tree, and every FinishCheck status is
 * driven by a real lane finding rather than a stubbed verdict.
 */

import { describe, expect, test } from 'bun:test';

import {
  type FinishCheck,
  type FinishReport,
  finishBody,
  finishContentEdit,
} from '../../../scripts/content-writer/content-writer-finish.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const CLEAN = 'A plain sentence about the repository.\n';

const PROSE_CUE = 'We will delve into the cutting-edge landscape.\n';
const HIDDEN = 'A draft with\u200B a zero width space.\n';

const checkNamed = (report: FinishReport, name: FinishCheck['name']) =>
  report.checks.filter((check) => check.name === name).at(0);

const fileSystemFor = (files: Readonly<Record<string, string>>): FileSystem => ({
  exists: async (path) => path in files,
  mkdir: async () => undefined,
  readFile: async (path, _encoding) => {
    const text = files[path];
    if (text === undefined) {
      throw new Error(`no file ${path}`);
    }
    return text;
  },
  rm: async () => undefined,
  writeFile: async () => undefined,
});

const runCommandFor = async (files: Readonly<Record<string, string>>, args: readonly string[]) => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: () => undefined,
  };
  await runCommand(
    {
      commands: { finish: finishBody({ fileSystem: fileSystemFor(files) }) },
      script: 'scripts/content-writer/content-writer-finish.ts',
      summary: 'Finish.',
    },
    ['finish', ...args],
    context,
  );
  return JSON.parse(out[0] ?? '');
};

describe('finishContentEdit', () => {
  test('reports three checks that all pass for a clean draft', async () => {
    const report = await finishContentEdit(
      ['/a/draft.md'],
      fileSystemFor({ '/a/draft.md': CLEAN }),
    );
    expect(report.exitCode).toBe(0);
    expect(report.checked).toEqual(['/a/draft.md']);
    expect(report.checks.map((check) => [check.name, check.status])).toEqual([
      ['prose-cues', 'passed'],
      ['reflow', 'passed'],
      ['sanitize', 'passed'],
    ]);
  });

  test('rejects a target that does not exist', async () => {
    await expect(
      finishContentEdit(['/a/missing.md'], fileSystemFor({ '/a/draft.md': CLEAN })),
    ).rejects.toThrow('Finish target does not exist: /a/missing.md');
  });

  test('fails the prose-cue check for a stock filler phrase', async () => {
    const report = await finishContentEdit(
      ['/a/draft.md'],
      fileSystemFor({ '/a/draft.md': PROSE_CUE }),
    );
    expect(checkNamed(report, 'prose-cues')?.status).toBe('failed');
    expect(checkNamed(report, 'prose-cues')?.detail).toContain('delve-into');
    expect(report.exitCode).toBe(1);
  });

  test('fails only the sanitize check for a hidden character', async () => {
    const report = await finishContentEdit(
      ['/a/draft.md'],
      fileSystemFor({ '/a/draft.md': HIDDEN }),
    );
    expect(checkNamed(report, 'sanitize')?.status).toBe('failed');
    expect(checkNamed(report, 'sanitize')?.detail).toContain('hidden-character: line 1');
    expect(checkNamed(report, 'prose-cues')?.status).toBe('passed');
    expect(report.exitCode).toBe(1);
  });

  test('measures every target it was handed, not just the first', async () => {
    const report = await finishContentEdit(
      ['/a/clean.md', '/a/draft.md'],
      fileSystemFor({ '/a/clean.md': CLEAN, '/a/draft.md': HIDDEN }),
    );
    expect(report.checked).toEqual(['/a/clean.md', '/a/draft.md']);
    expect(report.checks).toHaveLength(6);
    expect(report.exitCode).toBe(1);
  });

  test('reports a reflow failure when a target exceeds the line budget', async () => {
    // Empty lines reflow without joining anything, so the measurement stays fast while the
    // document still crosses the line budget.
    const overLimit = '\n'.repeat(1005);
    const report = await finishContentEdit(
      ['/a/draft.md'],
      fileSystemFor({ '/a/draft.md': overLimit }),
    );
    expect(checkNamed(report, 'reflow')?.status).toBe('failed');
    expect(checkNamed(report, 'reflow')?.detail).toContain('line-limit');
    expect(report.exitCode).toBe(1);
  });

  test('reports a reflow failure when a candidate changes the text structurally', async () => {
    const report = await finishContentEdit(
      ['/a/draft.md'],
      fileSystemFor({ '/a/draft.md': '---\nchannel: guard\n---\n\nThe document.\n' }),
    );
    expect(checkNamed(report, 'reflow')?.detail).toBe('No residual over-limit line reported.');
  });
});

describe('the finish command surface', () => {
  test('renders the exit code and the target count', async () => {
    const envelope = await runCommandFor({ '/a/draft.md': CLEAN }, ['/a/draft.md', '--report']);
    expect(envelope.data.checked).toEqual(['/a/draft.md']);
    expect(envelope.data.exitCode).toBe(0);
    expect(envelope.data.checks).toHaveLength(3);
  });

  const renderTextOf = (files: Readonly<Record<string, string>>) => {
    const body = finishBody({ fileSystem: fileSystemFor(files) });
    const renderText = body.renderText;
    if (renderText === undefined) {
      throw new Error('the finish body must render text');
    }
    return (report: FinishReport) => renderText(report);
  };

  test('renders every check and the ready verdict as text', async () => {
    const renderText = renderTextOf({ '/a/draft.md': CLEAN });
    const report = await finishContentEdit(
      ['/a/draft.md'],
      fileSystemFor({ '/a/draft.md': CLEAN }),
    );
    const text = renderText(report);
    expect(text).toContain('passed prose-cues: No prose cue flagged a line.');
    expect(text).toContain('passed reflow: No residual over-limit line reported.');
    expect(text).toContain('passed sanitize: No hidden character to strip.');
    expect(text).toContain('finish: ready over 1 target(s)');
  });

  test('renders a blocked verdict when one check fails', async () => {
    const renderText = renderTextOf({ '/a/draft.md': HIDDEN });
    const report = await finishContentEdit(
      ['/a/draft.md'],
      fileSystemFor({ '/a/draft.md': HIDDEN }),
    );
    const text = renderText(report);
    expect(text).toContain('failed sanitize:');
    expect(text).toContain('finish: blocked over 1 target(s)');
  });
});
