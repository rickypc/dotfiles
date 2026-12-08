import { describe, expect, mock, test } from 'bun:test';
import type { BoundaryBundle, BoundaryPrompt } from '../../../scripts/loom/boundary.js';
import {
  type EditData,
  editBody,
  type PreparedData,
  renderEdit,
} from '../../../scripts/loom/edit.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const PASSAGE = [
  '---',
  'description: A short document.',
  '---',
  '',
  'It is important to note that we must delve into the matter in 3 steps with `bun test`.',
  '',
].join('\n');

const CANDIDATE_A = 'We must explore the matter in 3 steps with `bun test`.';
const CANDIDATE_B = 'We must read the matter in 3 steps with `bun test`.';
const CANDIDATE_C = 'Furthermore we must inspect the matter in 3 steps with `bun test`.';
const THREE = `A: ${CANDIDATE_A}\nB: ${CANDIDATE_B}\nC: ${CANDIDATE_C}`;

const SPEC = (version: string) => `---\nspec-version: ${version}\n---\n\n# Channel\n\nA: x\n`;

const BASE_FILES: Readonly<Record<string, string>> = {
  '/abs/answer.txt': THREE,
  '/abs/doc.md': PASSAGE,
  '/abs/evidence.md': 'Evidence text',
  '/agents/AGENTS.md': PASSAGE,
  '/agents/templates/loom/compress.md': SPEC('v4'),
  '/agents/templates/loom/deslop.md': SPEC('v2'),
  '/agents/templates/loom/matrix.md': SPEC('v2'),
};

const BUNDLE: BoundaryBundle = {
  answerPath: '/tmp/loom/answer.txt',
  bundlePath: '/tmp/loom/bundle.json',
  prompt: { context: '', passage: '', responseContract: '', spec: '' },
};

const judge = (...extra: readonly string[]) => [
  '/abs/doc.md',
  '--channel',
  'deslop',
  '--candidates',
  '/abs/answer.txt',
  ...extra,
];

const makeContext = () => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [{ isDirectory: true, name: 'skills' }],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: () => undefined,
  };
  return { context, out };
};

const makeFileSystem = (files: Readonly<Record<string, string>>) => {
  const written: Record<string, string> = {};
  const fileSystem: FileSystem = {
    exists: async (path) => path in files || path in written,
    mkdir: async () => undefined,
    readFile: async (path, _encoding) => {
      const text = written[path] ?? files[path];
      if (text === undefined) {
        throw new Error(`no file ${path}`);
      }
      return text;
    },
    rm: async () => undefined,
    writeFile: async (path, content) => {
      written[path] = content;
    },
  };
  return { fileSystem, written };
};

const runEdit = async (
  args: readonly string[],
  files: Readonly<Record<string, string>> = BASE_FILES,
) => {
  const { fileSystem, written } = makeFileSystem(files);
  const prompts: BoundaryPrompt[] = [];
  const bundleFor = mock(async (prompt: BoundaryPrompt) => {
    prompts.push(prompt);
    return BUNDLE;
  });
  const { context, out } = makeContext();
  await runCommand(
    {
      commands: { edit: editBody({ agentsRoot: '/agents', bundleFor, fileSystem }) },
      script: 'scripts/loom/index.ts',
      summary: 'Edit.',
    },
    ['edit', ...args, '--format', 'json'],
    context,
  );
  return { bundleFor, envelope: JSON.parse(out[0] ?? ''), prompts, written };
};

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

  test('prints the child prompt, the answer file, and the next step for a prepared run', () => {
    const text = renderEdit({
      answerPath: '/t/answer.txt',
      bundlePath: '/t/bundle.json',
      channel: 'deslop',
      childPrompt: 'Read /t/bundle.json',
      path: '/a/doc.md',
    });
    expect(text).toContain('/a/doc.md: deslop channel prepared');
    expect(text).toContain('Read /t/bundle.json');
    expect(text).toContain('answer file: /t/answer.txt');
    expect(text).toContain('--candidates <answer file>');
  });

  test('renders a payload that is neither phase as JSON', () => {
    expect(renderEdit(null as unknown as EditData)).toBe(String(null));
    expect(renderEdit({ problem: 'two copies' } as unknown as EditData)).toContain('two copies');
    expect(renderEdit({ answerPath: 1 } as unknown as PreparedData)).toContain('answerPath');
  });
});

describe('the prepare phase', () => {
  test('writes one bundle and returns the child prompt without reading an answer', async () => {
    const { bundleFor, envelope, written } = await runEdit(['/abs/doc.md', '--channel', 'deslop']);
    expect(envelope.exitCode).toBe(0);
    expect(bundleFor).toHaveBeenCalledTimes(1);
    expect(envelope.data.answerPath).toBe('/tmp/loom/answer.txt');
    expect(envelope.data.bundlePath).toBe('/tmp/loom/bundle.json');
    expect(envelope.data.childPrompt).toContain('Read /tmp/loom/bundle.json and nothing else.');
    expect(envelope.data.path).toBe('/abs/doc.md');
    expect(Object.keys(written)).toEqual([]);
  });

  test('hands the child the template, the passage, the reply shape, and a context', async () => {
    const { prompts } = await runEdit(['/abs/doc.md', '--channel', 'deslop']);
    expect(prompts[0]?.spec).toContain('spec-version: v2');
    expect(prompts[0]?.passage).toBe(PASSAGE);
    expect(prompts[0]?.responseContract).toContain('A, B, C');
    expect(prompts[0]?.responseContract).toContain('different texts');
    expect(prompts[0]?.context).toBe('document: /abs/doc.md\nchannel: deslop');
  });

  test('takes the context the in-session caller supplies', async () => {
    const { prompts } = await runEdit([
      '/abs/doc.md',
      '--channel',
      'deslop',
      '--context',
      'The owner wants a plainer voice.',
    ]);
    expect(prompts[0]?.context).toBe('The owner wants a plainer voice.');
  });

  test('falls back to the stated facts when the supplied context is blank', async () => {
    const { prompts } = await runEdit(['/abs/doc.md', '--channel', 'deslop', '--context', '   ']);
    expect(prompts[0]?.context).toContain('document: /abs/doc.md');
  });

  test('resolves a relative document against the agents root', async () => {
    const { envelope } = await runEdit(['AGENTS.md', '--channel', 'deslop']);
    expect(envelope.data.path).toBe('/agents/AGENTS.md');
  });

  test('rejects a channel outside the three ids with a usage exit', async () => {
    const { envelope } = await runEdit(['/abs/doc.md', '--channel', 'voice']);
    expect(envelope.exitCode).toBe(2);
    expect(envelope.diagnostics[0]).toContain(
      'edit needs --channel with one of: compress, matrix, deslop.',
    );
  });

  test('rejects a run without --channel', async () => {
    const { envelope } = await runEdit(['/abs/doc.md']);
    expect(envelope.exitCode).toBe(2);
  });
});

describe('the judge phase', () => {
  test('returns three labeled candidates with guard verdicts and no pick', async () => {
    const { bundleFor, envelope } = await runEdit(judge());
    expect(envelope.exitCode).toBe(0);
    expect(bundleFor).not.toHaveBeenCalled();
    expect(envelope.data.candidates.map((row: { label: string }) => row.label)).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(envelope.data.candidates.map((row: { findings: string[] }) => row.findings)).toEqual([
      [],
      [],
      ['Banned filler is present: furthermore'],
    ]);
    expect(envelope.data.candidates.some((row: { selected: boolean }) => row.selected)).toBe(false);
  });

  test('derives protected spans and numbers from the passage', async () => {
    const dropped = `A: We must explore the matter.\nB: ${CANDIDATE_B}\nC: ${CANDIDATE_A} too`;
    const { envelope } = await runEdit(judge(), { ...BASE_FILES, '/abs/answer.txt': dropped });
    const findings: string[] = envelope.data.candidates[0].findings;
    expect(findings).toContain('Number is lost: 3');
    expect(findings).toContain('Protected span lost 1 of 1 backticked occurrences: bun test');
  });

  test('marks the candidate the caller picked and records one ledger row for it', async () => {
    const { envelope, written } = await runEdit(judge('--pick', 'B'));
    expect(envelope.data.candidates.map((row: { selected: boolean }) => row.selected)).toEqual([
      false,
      true,
      false,
    ]);
    const ledger = Object.keys(written).filter((path) => path.endsWith('ledger.jsonl'));
    expect(ledger).toEqual(['/agents/evals/instruction-engine/ledger.jsonl']);
    const row = JSON.parse(written[ledger[0] ?? ''] ?? '');
    expect(row.kind).toBe('edit');
    expect(row.reason).toBe('picked B');
    expect(row.document).toBe('../abs/doc.md');
    expect(row.measurement.candidates).toEqual([
      { findings: 0, label: 'A' },
      { findings: 0, label: 'B' },
      { findings: 1, label: 'C' },
    ]);
  });

  test('records a pick identical to the passage as rejected', async () => {
    const line = 'We must explore the matter.';
    const same = `A: ${line}\nB: ${CANDIDATE_B}\nC: ${CANDIDATE_C}`;
    const { written } = await runEdit(judge('--pick', 'A'), {
      ...BASE_FILES,
      '/abs/answer.txt': same,
      '/abs/doc.md': line,
    });
    const row = JSON.parse(written['/agents/evals/instruction-engine/ledger.jsonl'] ?? '');
    expect(row.status).toBe('rejected');
    expect(row.beforeSha256).toBe(row.afterSha256);
    expect(Object.keys(written).filter((path) => path.includes('/.snapshots/'))).toHaveLength(1);
  });

  test('records a pick with durable before and after snapshots', async () => {
    const { written } = await runEdit(judge('--pick', 'B'));
    const row = JSON.parse(written['/agents/evals/instruction-engine/ledger.jsonl'] ?? '');
    expect(row.status).toBe('recorded');
    expect(row.id).toMatch(/^engine-edit-[0-9a-f]{12}$/u);
    expect(written[`/agents/.snapshots/${row.afterSha256}.snapshot.md`]).toContain(
      'read the matter',
    );
    expect(written[`/agents/.snapshots/${row.beforeSha256}.snapshot.md`]).toBe(PASSAGE);
  });

  test('records a judged set without a pick as a ledger row with no after text', async () => {
    const { written } = await runEdit(judge());
    const row = JSON.parse(written['/agents/evals/instruction-engine/ledger.jsonl'] ?? '');
    expect(row.reason).toBe('judged without a pick');
    expect(row.afterSha256).toBeNull();
  });

  test('rejects a picked label that is not in the set before any ledger write', async () => {
    const { envelope, written } = await runEdit(judge('--pick', 'Z'));
    expect(envelope.exitCode).toBe(2);
    expect(envelope.diagnostics[0]).toContain('--pick Z is not one of A, B, C');
    expect(Object.keys(written)).toEqual([]);
  });

  test('rejects an answer with two identical candidates', async () => {
    const same = `A: ${CANDIDATE_A}\nB: ${CANDIDATE_A}\nC: ${CANDIDATE_C}`;
    const { envelope, written } = await runEdit(judge(), {
      ...BASE_FILES,
      '/abs/answer.txt': same,
    });
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('not three distinct labeled candidates');
    expect(Object.keys(written)).toEqual([]);
  });

  test('rejects an answer that is missing a label', async () => {
    const missing = `A: ${CANDIDATE_A}\nB: ${CANDIDATE_B}`;
    const { envelope } = await runEdit(judge(), { ...BASE_FILES, '/abs/answer.txt': missing });
    expect(envelope.exitCode).toBe(1);
  });

  test('reports an unreadable answer file as an envelope failure', async () => {
    const { envelope } = await runEdit([
      '/abs/doc.md',
      '--channel',
      'deslop',
      '--candidates',
      '/abs/missing.txt',
    ]);
    expect(envelope.exitCode).toBe(1);
    expect(envelope.diagnostics[0]).toContain('no file /abs/missing.txt');
  });
});

describe('the judge phase channels', () => {
  test('runs the compress channel guards against the passage as the source', async () => {
    const { envelope } = await runEdit([
      '/abs/doc.md',
      '--channel',
      'compress',
      '--candidates',
      '/abs/answer.txt',
    ]);
    expect(envelope.data.channel).toBe('compress');
    expect(envelope.data.candidates).toHaveLength(3);
    expect(
      envelope.data.candidates.every((row: { findings: string[] }) =>
        row.findings.every((finding) => !finding.startsWith('word-reduction:')),
      ),
    ).toBe(true);
  });

  test('escalates a matrix guard that has no evidence document', async () => {
    const { envelope } = await runEdit([
      '/abs/doc.md',
      '--channel',
      'matrix',
      '--candidates',
      '/abs/answer.txt',
    ]);
    expect(envelope.exitCode).toBe(0);
    expect(
      envelope.data.candidates.every((row: { findings: string[] }) =>
        row.findings.some((finding) => finding.startsWith('matrix-cell-traceability:')),
      ),
    ).toBe(true);
  });

  test('measures a matrix against the named evidence document', async () => {
    const table = ['| Option | Axis |', '| --- | --- |', '| A | Evidence text |'].join('\n');
    const answer = `A: ${table}\nB: ${table}\n| B2 | x |\nC: ${table}\n| C2 | y |`;
    const { envelope } = await runEdit(
      [
        '/abs/doc.md',
        '--channel',
        'matrix',
        '--candidates',
        '/abs/answer.txt',
        '--evidence',
        '/abs/evidence.md',
      ],
      { ...BASE_FILES, '/abs/answer.txt': answer },
    );
    const findings: string[] = envelope.data.candidates[0].findings;
    expect(findings.some((finding) => finding.startsWith('matrix-cell-traceability:'))).toBe(false);
  });
});

describe('phase flags', () => {
  test.each(['--pick', '--evidence'])('rejects %s without --candidates', async (flag) => {
    const { envelope, written } = await runEdit(['/abs/doc.md', '--channel', 'deslop', flag, 'B']);
    expect(envelope.exitCode).toBe(2);
    expect(envelope.diagnostics[0]).toContain('--pick and --evidence need --candidates.');
    expect(Object.keys(written)).toEqual([]);
  });
});

describe('probe evidence kept verbatim', () => {
  const DOC = '/agents/skills/demo/references/doc.md';
  const PROBES = '/agents/evals/skills/demo/comprehension/references-doc.json';
  const SENTENCE = 'we must delve into the matter in 3 steps';
  const files = (probes?: string): Readonly<Record<string, string>> => ({
    ...BASE_FILES,
    [DOC]: PASSAGE,
    ...(probes === undefined ? {} : { [PROBES]: probes }),
  });
  const probeFile = JSON.stringify({
    queries: [
      { evidence: SENTENCE },
      { evidence: 7 },
      { evidence: 'a sentence the document no longer has' },
    ],
  });
  const answer = (second: string) =>
    `A: ${second}\nB: Rewrite one in 3 steps with \`bun test\`.\nC: Rewrite two in 3 steps with \`bun test\`.`;

  test('lists the probe evidence in the child context', async () => {
    const { prompts } = await runEdit([DOC, '--channel', 'compress'], files(probeFile));
    expect(prompts[0]?.context).toContain(`- ${SENTENCE}`);
    expect(prompts[0]?.context).not.toContain('no longer has');
  });

  test('flags a candidate that drops a probe sentence and accepts a rewrapped one', async () => {
    const kept = `It is important that we must delve\ninto the matter in 3 steps with \`bun test\`.`;
    const { envelope } = await runEdit(
      [DOC, '--channel', 'compress', '--candidates', '/abs/answer.txt'],
      { ...files(probeFile), '/abs/answer.txt': answer(kept) },
    );
    const [first, second] = envelope.data.candidates as { findings: string[] }[];
    expect(first?.findings.some((text) => text.startsWith('Must-survive'))).toBe(false);
    expect(second?.findings).toContain(`Must-survive phrase is missing: ${SENTENCE}`);
  });

  test('adds nothing when the document has no probe file or no queries', async () => {
    const none = await runEdit([DOC, '--channel', 'compress'], files());
    const empty = await runEdit([DOC, '--channel', 'compress'], files('{}'));
    expect(none.prompts[0]?.context).toBe(`document: ${DOC}\nchannel: compress`);
    expect(empty.prompts[0]?.context).toBe(`document: ${DOC}\nchannel: compress`);
  });

  test('skips the probe lookup for a matrix channel', async () => {
    const { prompts } = await runEdit([DOC, '--channel', 'matrix'], files(probeFile));
    expect(prompts[0]?.context).toBe(`document: ${DOC}\nchannel: matrix`);
  });
});
