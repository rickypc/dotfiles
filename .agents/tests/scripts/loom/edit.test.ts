import { describe, expect, test } from 'bun:test';
import type { BoundaryPrompt } from '../../../scripts/loom/boundary.js';
import { type EditData, editBody, renderEdit } from '../../../scripts/loom/edit.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const PASSAGE = [
  '---',
  'description: A short document.',
  '---',
  '',
  'It is important to note that we must delve into the matter.',
  '',
].join('\n');

const CANDIDATE_A = '---\ndescription: A short document.\n---\n\nWe must explore the matter.\n';
const CANDIDATE_B = '---\ndescription: A short document.\n---\n\nWe must read the matter.\n';
const CANDIDATE_C = '---\ndescription: A short document.\n---\n\nWe must inspect the matter.\n';
const THREE = `A: ${CANDIDATE_A}\nB: ${CANDIDATE_B}\nC: ${CANDIDATE_C}`;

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

const verb = (
  files: Readonly<Record<string, string>>,
  raw: string,
  overrides: { readonly source?: string } = {},
) =>
  editBody({
    agentsRoot: '/agents',
    boundary: async () => raw,
    fileSystem: fileSystemFor(files),
    ...(overrides.source === undefined ? {} : { source: overrides.source }),
  });

describe('renderEdit', () => {
  test('prints every candidate with its guard findings and the surviving labels', () => {
    const text = renderEdit({
      candidates: [
        { findings: [], label: 'A', selected: true, text: 'x' },
        { findings: ['banned filler'], label: 'B', selected: false, text: 'y' },
      ],
      channel: 'deslop',
      path: '/a/doc.md',
    });
    expect(text).toContain('/a/doc.md: deslop channel, 2 candidate(s)');
    expect(text).toContain('  * A: 0 finding(s)');
    expect(text).toContain('      clears every guard');
    expect(text).toContain('  B: 1 finding(s)');
    expect(text).toContain('      banned filler');
    expect(text).toContain('1 candidate(s) cleared the guards: A');
  });

  test('reports when no candidate cleared the guards', () => {
    const text = renderEdit({
      candidates: [{ findings: ['banned filler'], label: 'A', selected: false, text: 'x' }],
      channel: 'deslop',
      path: '/a/doc.md',
    });
    expect(text).toContain('no candidate cleared the guards');
    expect(text).not.toContain('clears every guard');
  });
});

const runEdit = async (
  files: Readonly<Record<string, string>>,
  raw: string,
  args: readonly string[],
  source?: string,
) => {
  const { context, out } = makeContext();
  await runCommand(
    {
      commands: { edit: verb(files, raw, { source }) },
      script: 'scripts/loom/index.ts',
      summary: 'Edit.',
    },
    ['edit', ...args],
    context,
  );
  return JSON.parse(out[0] ?? '');
};

const DESLOP_SPEC = '---\nspec-version: v2\n---\n\n# Deslop\n\nA: x\n';

const FILES_DESLOP: Readonly<Record<string, string>> = {
  '/abs/doc.md': PASSAGE,
  '/agents/templates/loom/deslop.md': DESLOP_SPEC,
};

describe('the edit verb', () => {
  test('returns three labeled candidates with guard verdicts', async () => {
    const envelope = await runEdit(
      { '/abs/doc.md': PASSAGE, '/agents/templates/loom/deslop.md': DESLOP_SPEC },
      THREE,
      ['/abs/doc.md', '--channel', 'deslop', '--format', 'json'],
    );
    expect(envelope.exitCode).toBe(0);
    expect(envelope.data.channel).toBe('deslop');
    expect(envelope.data.candidates.map((row: { label: string }) => row.label)).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(envelope.data.candidates.every((row: { text: string }) => row.text.length > 0)).toBe(
      true,
    );
  });

  test('rejects a channel outside the three ids with a usage exit', async () => {
    const envelope = await runEdit({ '/abs/doc.md': PASSAGE }, THREE, [
      '/abs/doc.md',
      '--channel',
      'voice',
      '--format',
      'json',
    ]);
    expect(envelope.exitCode).toBe(2);
    expect(envelope.diagnostics[0]).toContain(
      'edit needs --channel with one of: compress, matrix, deslop.',
    );
  });
});

describe('the edit verb candidate set', () => {
  test('rejects a candidate set with two identical candidates', async () => {
    const envelope = await runEdit(
      FILES_DESLOP,
      `A: ${CANDIDATE_A}\nB: ${CANDIDATE_A}\nC: ${CANDIDATE_C}`,
      ['/abs/doc.md', '--channel', 'deslop', '--format', 'json'],
    );
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('are the same text');
    expect(envelope.diagnostics[0]).toContain('A and B');
  });

  test('rejects a candidate set missing a label', async () => {
    const envelope = await runEdit(FILES_DESLOP, `A: ${CANDIDATE_A}\nB: ${CANDIDATE_B}`, [
      '/abs/doc.md',
      '--channel',
      'deslop',
      '--format',
      'json',
    ]);
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('missing C');
  });
});

describe('the edit verb label set', () => {
  test('rejects a repeated label', async () => {
    const envelope = await runEdit(
      FILES_DESLOP,
      `A: ${CANDIDATE_A}\nA: ${CANDIDATE_A}\nC: ${CANDIDATE_C}`,
      ['/abs/doc.md', '--channel', 'deslop', '--format', 'json'],
    );
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('appears more than once');
  });

  test('rejects an unknown label', async () => {
    const envelope = await runEdit(
      FILES_DESLOP,
      `A: ${CANDIDATE_A}\nZ: ${CANDIDATE_B}\nC: ${CANDIDATE_C}`,
      ['/abs/doc.md', '--channel', 'deslop', '--format', 'json'],
    );
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('Candidate label Z is not one of A, B, C');
  });

  test('rejects an empty candidate', async () => {
    const envelope = await runEdit(FILES_DESLOP, `A: ${CANDIDATE_A}\nB:\nC: ${CANDIDATE_C}`, [
      '/abs/doc.md',
      '--channel',
      'deslop',
      '--format',
      'json',
    ]);
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('Candidate B is empty');
  });

  test('marks the candidate the caller picked', async () => {
    const envelope = await runEdit(
      {
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/deslop.md': '---\nspec-version: v2\n---\n\n# Deslop\n\nA: x\n',
      },
      THREE,
      ['/abs/doc.md', '--channel', 'deslop', '--candidate', 'B', '--format', 'json'],
    );
    expect(
      envelope.data.candidates.filter((row: { selected: boolean }) => row.selected),
    ).toHaveLength(1);
    expect(envelope.data.candidates[1].selected).toBe(true);
  });

  test('rejects a picked label that is not in the set', async () => {
    const envelope = await runEdit(
      {
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/deslop.md': '---\nspec-version: v2\n---\n\n# Deslop\n\nA: x\n',
      },
      THREE,
      ['/abs/doc.md', '--channel', 'deslop', '--candidate', 'Z', '--format', 'json'],
    );
    expect(envelope.exitCode).toBe(2);
    expect(envelope.diagnostics[0]).toContain('--candidate Z is not one of A, B, C');
  });

  test('resolves a relative document against the agents root', async () => {
    const envelope = await runEdit(
      {
        '/agents/AGENTS.md': PASSAGE,
        '/agents/templates/loom/deslop.md': '---\nspec-version: v2\n---\n\n# Deslop\n\nA: x\n',
      },
      THREE,
      ['AGENTS.md', '--channel', 'deslop', '--format', 'json'],
    );
    expect(envelope.data.path).toBe('/agents/AGENTS.md');
  });
});

describe('the edit verb channels', () => {
  test('runs the compress channel guards', async () => {
    const envelope = await runEdit(
      {
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/compress.md': '---\nspec-version: v4\n---\n\n# Compress\n\nA: x\n',
      },
      THREE,
      ['/abs/doc.md', '--channel', 'compress', '--format', 'json'],
      PASSAGE,
    );
    expect(envelope.data.channel).toBe('compress');
    expect(envelope.data.candidates).toHaveLength(3);
  });

  test('runs the matrix channel guards', async () => {
    const envelope = await runEdit(
      {
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/matrix.md': '---\nspec-version: v2\n---\n\n# Matrix\n\nA: x\n',
      },
      THREE,
      ['/abs/doc.md', '--channel', 'matrix', '--format', 'json'],
    );
    expect(envelope.data.channel).toBe('matrix');
    expect(envelope.data.candidates).toHaveLength(3);
  });

  test('escalates a matrix guard that has no evidence document', async () => {
    const envelope = await runEdit(
      {
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/matrix.md': '---\nspec-version: v2\n---\n\n# Matrix\n\nA: x\n',
      },
      THREE,
      ['/abs/doc.md', '--channel', 'matrix', '--format', 'json'],
    );
    expect(envelope.exitCode).toBe(0);
    expect(
      envelope.data.candidates.every((row: { findings: string[] }) =>
        row.findings.some((finding) => finding.startsWith('matrix-cell-traceability:')),
      ),
    ).toBe(true);
  });

  test('reports a boundary failure as an envelope failure', async () => {
    const files = {
      '/abs/doc.md': PASSAGE,
      '/agents/templates/loom/deslop.md': '---\nspec-version: v2\n---\n\n# Deslop\n\nA: x\n',
    };
    const body = editBody({
      agentsRoot: '/agents',
      boundary: async () => {
        throw new Error('boundary down');
      },
      fileSystem: fileSystemFor(files),
    });
    const { context, out } = makeContext();
    await runCommand(
      { commands: { edit: body }, script: 'scripts/loom/index.ts', summary: 'Edit.' },
      ['edit', '/abs/doc.md', '--channel', 'deslop', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('boundary down');
  });

  test('renders the failure payload as JSON rather than reaching for candidate fields', async () => {
    const body = editBody({
      agentsRoot: '/agents',
      boundary: async () => {
        throw new Error('boundary down');
      },
      fileSystem: fileSystemFor({
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/deslop.md': '---\nspec-version: v2\n---\n\n# Deslop\n\nA: x\n',
      }),
    });
    const { context, err } = makeContext();
    await runCommand(
      { commands: { edit: body }, script: 'scripts/loom/index.ts', summary: 'Edit.' },
      ['edit', '/abs/doc.md', '--channel', 'deslop', '--format', 'text'],
      context,
    );
    // A failed text-format envelope renders on the error stream, and the renderer receives the error
    // payload rather than a candidate set, so it must render that payload instead of crashing.
    expect(err.join('')).toContain('## Passage to rewrite');
    expect(err.join('')).not.toContain('TypeError');
  });

  test('renders an error payload that is not a candidate set as JSON', () => {
    expect(renderEdit(null as unknown as EditData)).toBe(String(null));
    expect(renderEdit({ prompt: 'the prompt' } as unknown as EditData)).toContain('the prompt');
  });
});

describe('the edit verb argument surface', () => {
  test('rejects a run without --channel', async () => {
    const envelope = await runEdit({ '/abs/doc.md': PASSAGE }, THREE, [
      '/abs/doc.md',
      '--format',
      'json',
    ]);
    expect(envelope.exitCode).toBe(2);
  });
});

describe('the edit verb boundary prompt', () => {
  const promptFor = async (args: readonly string[], source?: string) => {
    let prompt: BoundaryPrompt | undefined;
    const body = editBody({
      agentsRoot: '/agents',
      boundary: async (received) => {
        prompt = received;
        return THREE;
      },
      fileSystem: fileSystemFor({
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/deslop.md': DESLOP_SPEC,
      }),
      ...(source === undefined ? {} : { source }),
    });
    const { context, out } = makeContext();
    await runCommand(
      { commands: { edit: body }, script: 'scripts/loom/index.ts', summary: 'Edit.' },
      ['edit', '/abs/doc.md', '--channel', 'deslop', '--format', 'json', ...args],
      context,
    );
    expect(prompt).toBeDefined();
    return { envelope: JSON.parse(out[0] ?? ''), prompt: prompt as BoundaryPrompt };
  };

  test('hands the boundary the template, the passage, the reply shape, and a context', async () => {
    const { prompt } = await promptFor([]);
    expect(prompt.spec).toBe(DESLOP_SPEC);
    expect(prompt.passage).toBe(PASSAGE);
    expect(prompt.responseContract).toContain('A, B, C');
    expect(prompt.responseContract).toContain('different texts');
    expect(prompt.context).toContain('document: /abs/doc.md');
    expect(prompt.context).toContain('channel: deslop');
    expect(prompt.context).toContain('evidence document: none supplied');
  });

  test('takes the context the in-session caller supplies', async () => {
    const { prompt } = await promptFor(['--context', 'The owner wants a plainer voice.']);
    expect(prompt.context).toBe('The owner wants a plainer voice.');
  });

  test('names the evidence document in the context when one was supplied', async () => {
    const { prompt } = await promptFor([], '/abs/evidence.md');
    expect(prompt.context).toContain('evidence document: /abs/evidence.md');
    expect(prompt.responseContract).toContain('A, B, C');
  });

  test('carries the rendered prompt on the failure so the caller can retry it verbatim', async () => {
    const body = editBody({
      agentsRoot: '/agents',
      boundary: async () => {
        throw new Error('boundary down');
      },
      fileSystem: fileSystemFor({
        '/abs/doc.md': PASSAGE,
        '/agents/templates/loom/deslop.md': DESLOP_SPEC,
      }),
    });
    const { context, out } = makeContext();
    await runCommand(
      { commands: { edit: body }, script: 'scripts/loom/index.ts', summary: 'Edit.' },
      ['edit', '/abs/doc.md', '--channel', 'deslop', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data.prompt).toContain('## Passage to rewrite');
    expect(envelope.data.prompt).toContain('delve into the matter');
  });
});
