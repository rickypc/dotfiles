import { describe, expect, test } from 'bun:test';
import {
  checkDocument,
  checkInstructionSize,
  createCommand,
  estimateTokens,
  measureDocument,
  renderReceipt,
} from '../../../scripts/validate/instruction-size.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const skillText = (description: string, lines = 3, filler = 'x'): string =>
  `---\nname: demo\ndescription: ${description}\n---\n${Array.from({ length: lines }, () => filler).join('\n')}\n`;
const tree = (files: Record<string, string>): FileSystem => ({
  exists: async (path) => path in files,
  mkdir: async () => undefined,
  readdir: async (directory) =>
    [
      ...new Set(
        Object.keys(files)
          .filter((path) => path.startsWith(`${directory}/`))
          .map((path) => path.slice(directory.length + 1).split('/')[0] as string),
      ),
    ].map((name) => ({ isDirectory: () => !name.includes('.'), name })),
  readFile: async (path) => files[path] ?? '',
  rm: async () => {},
  writeFile: async () => {},
});
describe('measureDocument', () => {
  test('counts lines, estimates tokens and measures the description', () => {
    const text = skillText('A short one.', 2);
    expect(measureDocument(text)).toEqual({
      description: 12,
      lines: text.replace(/\n$/u, '').split('\n').length,
      tokens: estimateTokens(text),
    });
    expect(estimateTokens('abcdefgh')).toBe(2);
  });
  test('measures a missing or non-text description as zero', () => {
    expect(measureDocument('plain text\n').description).toBe(0);
    expect(measureDocument('---\ndescription: 5\n---\nbody\n').description).toBe(0);
  });
});
describe('checkDocument', () => {
  test('passes a skill inside every ceiling and an agents file inside its line ceiling', () => {
    expect(checkDocument('skills/a/SKILL.md', skillText('ok'), 'skill')).toEqual([]);
    expect(checkDocument('AGENTS.md', 'one\ntwo\n', 'agents')).toEqual([]);
    expect(checkDocument('skills/a/references/r.md', 'a\n'.repeat(900), 'reference')).toEqual([]);
  });
  test('reports each ceiling a document is over', () => {
    const text = skillText('d'.repeat(1100), 600, 'word '.repeat(40));
    const findings = checkDocument('skills/a/SKILL.md', text, 'skill');
    expect(findings).toEqual([
      'skills/a/SKILL.md: description 1100 is over the 1024 ceiling.',
      expect.stringContaining('lines 604 is over the 500 ceiling.'),
      expect.stringContaining('tokens'),
    ]);
    expect(checkDocument('AGENTS.md', 'a\n'.repeat(120), 'agents')).toEqual([
      'AGENTS.md: lines 120 is over the 100 ceiling.',
    ]);
  });
  test.each([
    ['an email address', 'Write to dana@corp.example.org for access.', 'dana@corp.example.org'],
    ['a phone number', 'Call 555-867-5309 tonight.', '555-867-5309'],
    ['a person or user name in a home path', 'Open /Users/dana/work/app now.', '/Users/dana'],
    ['a person or user name in a home path', 'Open /home/dana/work now.', '/home/dana'],
  ])('rejects %s in any document kind', (kind, line, found) => {
    for (const docKind of ['agents', 'reference', 'skill'] as const) {
      expect(checkDocument('x.md', `${skillText('ok')}${line}\n`, docKind)).toEqual([
        `x.md: holds personal information, ${kind} (${found}); use example or a placeholder.`,
      ]);
    }
  });
  test('allows the example user and a placeholder in a home path', () => {
    const text = `${skillText('ok')}Open /Users/example/app and /home/<user>/app and /Users/<name>/x.\n`;
    expect(checkDocument('x.md', text, 'reference')).toEqual([]);
  });
  test('rejects a coding-assistant product name in any document kind', () => {
    for (const kind of ['agents', 'reference', 'skill'] as const) {
      expect(checkDocument('x.md', `${skillText('ok')}Works in Claude and Kiro.\n`, kind)).toEqual([
        'x.md: names a coding-assistant product (Claude); use <pattern>.',
      ]);
    }
  });
  test.each([
    ['dsh', 'Run it under dsh and it works.'],
    ['DSH', 'Run it under DSH and it works.'],
    ['DeepSeek Harness', 'Run it under DeepSeek Harness and it works.'],
  ])('rejects the product name %s whatever its casing', (found, line) => {
    for (const kind of ['agents', 'reference', 'skill'] as const) {
      expect(checkDocument('x.md', `${skillText('ok')}${line}\n`, kind)).toEqual([
        `x.md: names a coding-assistant product (${found}); use <pattern>.`,
      ]);
    }
  });
});
describe('checkInstructionSize', () => {
  const root = '/agents';
  const files = {
    '/agents/AGENTS.md': 'short\n',
    '/agents/skills/a/references/r.md': 'reference text\n',
    '/agents/skills/a/SKILL.md': skillText('ok'),
    '/agents/skills/b/SKILL.md': skillText('ok', 600),
  };
  test('walks AGENTS.md and every markdown file under skills and reports the findings', async () => {
    const receipt = await checkInstructionSize(tree(files), root);
    expect(receipt.checked).toBe(4);
    expect(receipt.findings).toEqual([expect.stringContaining('skills/b/SKILL.md: lines')]);
  });
  test('skips every evolve- skill so its generated frontmatter is never measured', async () => {
    const receipt = await checkInstructionSize(
      tree({
        '/agents/AGENTS.md': 'short\n',
        '/agents/skills/a/SKILL.md': skillText('ok'),
        '/agents/skills/evolve-demo/references/r.md': 'reference text\n',
        '/agents/skills/evolve-demo/SKILL.md': skillText('ok', 600),
      }),
      root,
    );
    expect(receipt.checked).toBe(2);
    expect(receipt.findings).toEqual([]);
  });
  test('checks the project AGENTS.override.md beside the agents root and needs no AGENTS.md', async () => {
    const project = tree({
      '/agents/../AGENTS.override.md': 'a\n'.repeat(120),
      '/agents/skills/a/SKILL.md': skillText('ok'),
    });
    const receipt = await checkInstructionSize(project, root);
    expect(receipt.checked).toBe(2);
    expect(receipt.findings).toEqual(['AGENTS.override.md: lines 120 is over the 100 ceiling.']);
  });
  test('treats a file system without directory listing as having no skills', async () => {
    const bare: FileSystem = { ...tree({ '/agents/AGENTS.md': 'a\n' }), readdir: undefined };
    expect((await checkInstructionSize(bare, root)).checked).toBe(1);
  });
});
describe('renderReceipt and the command', () => {
  test('renders a pass and a failure', () => {
    expect(renderReceipt({ checked: 4, findings: [] })).toBe(
      'instruction-size: passed - 4 documents within their ceilings.',
    );
    expect(renderReceipt({ checked: 4, findings: ['a', 'b'] })).toBe(
      'instruction-size: failed - 2 finding(s).\na\nb',
    );
  });
  test('returns the receipt when clean, throws it when not, and honors --agents-root', async () => {
    const clean = createCommand({
      agentsRoot: '/agents',
      fileSystem: tree({ '/agents/AGENTS.md': 'a\n' }),
    });
    const dirty = createCommand({
      agentsRoot: '/agents',
      fileSystem: tree({ '/agents/AGENTS.md': 'a\n'.repeat(150) }),
    });
    const run = (command: typeof clean, agentsRoot?: string) =>
      (command as { run: (input: unknown, context: unknown) => Promise<unknown> }).run(
        { agentsRoot },
        {},
      );
    expect(await run(clean)).toEqual({ checked: 1, findings: [] });
    expect(run(dirty)).rejects.toThrow('instruction-size: failed');
    expect(await run(clean, '/agents')).toEqual({ checked: 1, findings: [] });
  });
});
