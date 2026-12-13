import { expect, test } from 'bun:test';

import type { CommandDeclaration } from '../../../utils/cli/declaration.js';
import { parseCommandLine } from '../../../utils/cli/parse.js';
import { UsageError } from '../../../utils/cli/usage-error.js';

const single: CommandDeclaration<string> = {
  arity: [1, 2],
  options: {
    dry: { description: 'preview only', type: 'boolean' },
    tag: { description: 'a tag', multiple: true, short: 't', type: 'string' },
  },
  positionals: '<input> [output]',
  run: () => 'ok',
  script: 'scripts/example.ts',
  summary: 'Example.',
};

const group: CommandDeclaration<string> = {
  commands: {
    check: {
      options: { dry: { description: 'preview', type: 'boolean' } },
      run: () => 'c',
      summary: 'Check.',
    },
    record: { arity: [1, 1], positionals: '<path>', run: () => 'r', summary: 'Record.' },
  },
  script: 'scripts/group.ts',
  summary: 'Group.',
};

const parsed = (declaration: CommandDeclaration<string>, args: readonly string[]) => {
  const result = parseCommandLine(declaration, args);
  if (result.kind !== 'run') {
    throw new Error('expected a run result');
  }
  return result;
};

test('parses positionals, booleans, repeated and short string options', () => {
  const { input, format } = parsed(single, [
    'a.json',
    '--dry',
    '-t',
    'x',
    '--tag',
    'y',
    'out.json',
  ]);
  expect(input.positionals).toEqual(['a.json', 'out.json']);
  expect(input.values.dry).toBe(true);
  expect(input.values.tag).toEqual(['x', 'y']);
  expect(input.command).toBeUndefined();
  expect(input.agentsRoot).toBeUndefined();
  expect(format).toBe('json');
});

test('treats --help, -h, and --usage as one help switch', () => {
  for (const flag of ['--help', '-h', '--usage']) {
    expect(parseCommandLine(single, [flag])).toMatchObject({
      kind: 'help',
      text: expect.stringContaining('Usage: bun <agents-root>/scripts/example.ts'),
    });
  }
});

test('answers help even when other required input is missing or invalid', () => {
  expect(parseCommandLine(single, ['--help', '--format', 'nope']).kind).toBe('help');
});

test('reads the shared --format and --agents-root switches', () => {
  const result = parsed(single, ['a', '--format', 'text', '--agents-root', '/root']);
  expect(result.format).toBe('text');
  expect(result.input.agentsRoot).toBe('/root');
});

test('rejects an unknown format, unknown flag, and missing flag value as usage errors', () => {
  for (const args of [
    ['a', '--format', 'xml'],
    ['a', '--nope'],
    ['a', '--tag'],
  ]) {
    expect(() => parseCommandLine(single, args)).toThrow(UsageError);
  }
});

test('rejects a wrong positional count with the declared grammar', () => {
  expect(() => parseCommandLine(single, [])).toThrow('<input> [output]');
  expect(() => parseCommandLine(single, ['a', 'b', 'c'])).toThrow(UsageError);
});

test('selects a subcommand and checks its own arity', () => {
  const result = parsed(group, ['record', 'p.json']);
  expect(result.input.command).toBe('record');
  expect(result.input.positionals).toEqual(['p.json']);
  expect(result.body.summary).toBe('Record.');
  expect(() => parseCommandLine(group, ['record'])).toThrow(UsageError);
});

test('falls back to the default subcommand when the first positional names none', () => {
  const withDefault: CommandDeclaration<string> = { ...group, defaultCommand: 'record' };
  const implicit = parsed(withDefault, ['p.json']);
  expect(implicit.input.command).toBe('record');
  expect(implicit.input.positionals).toEqual(['p.json']);
  expect(parsed(withDefault, ['record', 'p.json']).input.positionals).toEqual(['p.json']);
  expect(parsed(withDefault, ['check']).input.command).toBe('check');
  expect(() => parseCommandLine(withDefault, [])).toThrow(UsageError);
});

test('rejects a missing or unknown subcommand', () => {
  expect(() => parseCommandLine(group, [])).toThrow('Expected one of: check, record');
  expect(() => parseCommandLine(group, ['bogus'])).toThrow('Unknown command "bogus"');
});

test('rejects an option that belongs to a different subcommand', () => {
  expect(parsed(group, ['check', '--dry']).input.values.dry).toBe(true);
  expect(() => parseCommandLine(group, ['record', 'p', '--dry'])).toThrow('--dry');
});

test('refuses declarations that redefine a shared switch', () => {
  const clash: CommandDeclaration<string> = {
    ...single,
    options: { format: { description: 'x', type: 'string' } },
  };
  expect(() => parseCommandLine(clash, ['a'])).toThrow('reserved');
});

const conflicting: CommandDeclaration<string> = {
  commands: {
    edit: {
      arity: [1, 1],
      options: { candidates: { description: 'answer file', type: 'string', value: 'path' } },
      positionals: '<document-path>',
      run: () => 'e',
      summary: 'Edit.',
    },
    record: {
      arity: [0, Number.POSITIVE_INFINITY],
      options: {
        candidates: { description: 'score candidates', type: 'boolean' },
        'dry-run': { description: 'preview only', type: 'boolean' },
      },
      positionals: '<request-json>',
      run: () => 'r',
      summary: 'Record.',
    },
  },
  script: 'scripts/conflict.ts',
  summary: 'One flag name, two sibling meanings.',
};

test('keeps one flag name boolean in one sibling and valued in the other', () => {
  // The production change this encodes: merging sibling options into one map made edit's string
  // --candidates shadow record's boolean --candidates, so the request path was eaten as the flag
  // value and `record --dry-run --candidates <request>` reported "argument missing".
  const request = parsed(conflicting, ['record', '--dry-run', '--candidates', 'req.json']);
  expect(request.input.command).toBe('record');
  expect(request.input.values.candidates).toBe(true);
  expect(request.input.values['dry-run']).toBe(true);
  expect(request.input.positionals).toEqual(['req.json']);
  const judged = parsed(conflicting, ['edit', 'doc.md', '--candidates', 'ans.json']);
  expect(judged.input.command).toBe('edit');
  expect(judged.input.values.candidates).toBe('ans.json');
  expect(judged.input.positionals).toEqual(['doc.md']);
});

test('finds the command name past the switches that precede it', () => {
  const shared = parsed(conflicting, ['--agents-root', '/root', 'record', 'req.json']);
  expect(shared.input.command).toBe('record');
  expect(shared.input.agentsRoot).toBe('/root');
  expect(shared.input.positionals).toEqual(['req.json']);
  const valued = parsed(single, ['--tag', 'x', 'a.json']);
  expect(valued.input.positionals).toEqual(['a.json']);
  expect(valued.input.values.tag).toEqual(['x']);
  const inline = parsed(single, ['--tag=y', 'a.json']);
  expect(inline.input.positionals).toEqual(['a.json']);
  expect(inline.input.values.tag).toEqual(['y']);
  const shorted = parsed(single, ['-t', 'x', 'a.json']);
  expect(shorted.input.positionals).toEqual(['a.json']);
  expect(shorted.input.values.tag).toEqual(['x']);
  const booleaned = parsed(single, ['--dry', 'a.json']);
  expect(booleaned.input.positionals).toEqual(['a.json']);
  expect(booleaned.input.values.dry).toBe(true);
});

test('stops command discovery at the option terminator', () => {
  expect(() => parseCommandLine(conflicting, ['--', 'record'])).toThrow(
    'Expected one of: edit, record',
  );
  const implicit: CommandDeclaration<string> = { ...group, defaultCommand: 'record' };
  expect(parsed(implicit, ['--', 'p.json']).input.positionals).toEqual(['p.json']);
});

test('names the command when an option belongs to a different sibling', () => {
  expect(() => parseCommandLine(conflicting, ['edit', 'doc.md', '--dry-run'])).toThrow(
    'Option --dry-run does not apply to "edit".',
  );
  expect(() => parseCommandLine(single, ['a', '--dry=1'])).toThrow(UsageError);
});

test('falls back to the default command when the first positional names none', () => {
  const withDefault: CommandDeclaration<string> = { ...group, defaultCommand: 'record' };
  const result = parsed(withDefault, ['bogus']);
  expect(result.input.command).toBe('record');
  expect(result.input.positionals).toEqual(['bogus']);
});
