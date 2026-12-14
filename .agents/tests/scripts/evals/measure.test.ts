import { describe, expect, mock, test } from 'bun:test';
import { createCommand } from '../../../scripts/evals/index.js';
import { measureBody, renderMeasure } from '../../../scripts/evals/measure.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';

const SLOP = 'It is important to note that we must delve into the matter.';
const CLEAN = 'The rule is stated.';

const makeContext = () => {
  const out: string[] = [];
  const err: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [{ isDirectory: true, name: 'skills' }],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => err.push(message),
  };
  return { context, err, out };
};

const measureCommand = (files: Readonly<Record<string, string>>, agentsRoot = '/agents') => {
  const readText = mock(async (path: string) => {
    const text = files[path];
    if (text === undefined) {
      throw new Error(`missing fixture for ${path}`);
    }
    return text;
  });
  return { agentsRoot, dependencies: { readText }, measureBodyFor: measureBody({ readText }) };
};

describe('renderMeasure', () => {
  test('prints one clean line for a document with no finding and no escalation', () => {
    expect(renderMeasure([{ escalations: [], findings: [], path: '/a/doc.md' }])).toBe(
      '/a/doc.md: clean',
    );
  });

  test('prints every finding indented under the document', () => {
    expect(
      renderMeasure([
        { escalations: [], findings: ['Banned filler is present: delve into'], path: '/a/doc.md' },
      ]),
    ).toBe('/a/doc.md: 1 finding(s)\n  finding Banned filler is present: delve into');
  });

  test('prints every escalation with its needs prefix', () => {
    expect(
      renderMeasure([
        {
          escalations: ['matrix-cell-traceability: needs the evidence document.'],
          findings: [],
          path: '/a/doc.md',
        },
      ]),
    ).toBe(
      '/a/doc.md: 0 finding(s)\n  needs matrix-cell-traceability: needs the evidence document.',
    );
  });

  test('prints one block per document and no placeholder for none', () => {
    expect(renderMeasure([])).toBe('No document was measured.');
    expect(
      renderMeasure([
        { escalations: [], findings: [], path: '/a/one.md' },
        { escalations: [], findings: [], path: '/a/two.md' },
      ]),
    ).toBe('/a/one.md: clean\n/a/two.md: clean');
  });
});

describe('the measure verb', () => {
  test('measures an absolute document with every lane', async () => {
    const { measureBodyFor } = measureCommand({ '/abs/slop.md': SLOP });
    const { context, out } = makeContext();
    const exitCode = await runCommand(
      {
        commands: { measure: measureBodyFor },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', '/abs/slop.md', '--format', 'json'],
      context,
    );
    expect(exitCode).toBe(0);
    expect(JSON.parse(out[0] ?? '').data[0].path).toBe('/abs/slop.md');
  });

  test('reports the deslop findings a document carries', async () => {
    const readText = mock(async () => SLOP);
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { measure: measureBody({ readText }) },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', '/abs/slop.md', '--lane', 'deslop', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data[0].findings).toContain('Banned filler is present: delve into');
    expect(envelope.data[0].escalations).toEqual([]);
  });

  test('reads a clean document with no finding', async () => {
    const readText = mock(async () => CLEAN);
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { measure: measureBody({ readText }) },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', '/abs/clean.md', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data[0].findings).toEqual([]);
  });
});

describe('the measure verb under --check', () => {
  test('exits nonzero under --check when a document carries a finding', async () => {
    const readText = mock(async () => SLOP);
    const { context, out } = makeContext();
    const code = await runCommand(
      {
        commands: { measure: measureBody({ readText }) },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', '/abs/slop.md', '--lane', 'deslop', '--check', '--format', 'json'],
      context,
    );
    expect(code).toBe(1);
    expect(out.join('')).toContain('1 document(s) carry findings.');
  });

  test('exits zero under --check when no document carries a finding', async () => {
    const readText = mock(async () => CLEAN);
    const { context } = makeContext();
    const code = await runCommand(
      {
        commands: { measure: measureBody({ readText }) },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', '/abs/clean.md', '--lane', 'notice', '--check', '--format', 'json'],
      context,
    );
    expect(code).toBe(0);
  });

  test('resolves a relative document against the agents root', async () => {
    const readText = mock(async () => CLEAN);
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { measure: measureBody({ readText }) },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', 'AGENTS.md', '--agents-root', '/other', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data[0].path).toBe('/other/AGENTS.md');
  });

  test('measures one row per document and keeps declaration order', async () => {
    const readText = mock(async (path: string) => (path.endsWith('slop.md') ? SLOP : CLEAN));
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { measure: measureBody({ readText }) },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', '/abs/slop.md', '/abs/clean.md', '--lane', 'deslop', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data.map((row: { path: string }) => row.path)).toEqual([
      '/abs/slop.md',
      '/abs/clean.md',
    ]);
  });

  test('selects the guard lane for --lane guard', async () => {
    const readText = mock(async () => '| a | b |\n| --- | --- |\n| 1 | 2 |');
    const { context, out } = makeContext();
    await runCommand(
      {
        commands: { measure: measureBody({ readText }) },
        script: 'scripts/evals/index.ts',
        summary: 'Measure.',
      },
      ['measure', '/abs/table.md', '--lane', 'guard', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data[0].escalations).toContain(
      'matrix-cell-traceability: Cell traceability needs the evidence document.',
    );
  });

  test('declares every lane in its usage text', () => {
    const command = createCommand();
    const body = command.commands?.measure;
    expect(body?.lanes?.map((lane) => lane.id)).toEqual(['condense', 'deslop', 'guard', 'notice']);
  });
});
