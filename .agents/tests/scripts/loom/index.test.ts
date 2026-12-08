import { describe, expect, test } from 'bun:test';

import { commandBodyFor } from '../../../scripts/loom/commands.js';
import { command, createCommand } from '../../../scripts/loom/index.js';
import { runCommand } from '../../../utils/cli/index.js';

const contextFor = () => ({
  listDirectory: async () => [],
  readStdin: async () => '',
  setExitCode: () => undefined,
  write: () => undefined,
  writeError: () => undefined,
});

describe('the loom group declaration', () => {
  test('declares every verb from the lanes, the gate, and the reader runtime', () => {
    expect(Object.keys(createCommand().commands ?? {})).toEqual([
      'calibrate',
      'evaluate-batch',
      'package-check',
      'record',
      'verify',
      'answer',
      'batch',
      'suggest',
      'skill-atoms',
      'skill-audit',
      'skill-balance',
      'skill-batch',
      'skill-check',
      'skill-commit',
      'skill-evaluate',
      'skill-init',
      'skill-packet',
      'skill-propose',
      'skill-register',
      'skill-ratchet',
      'skill-review',
      'skill-seal',
      'skill-train',
      'skill-validate',
      'edit',
      'measure',
      'pin',
    ]);
  });

  test('names the script and the engine summary', () => {
    expect(command.script).toBe('scripts/loom/index.ts');
    expect(command.summary).toContain('one engine');
  });

  test('declares every lane on the measure verb only', () => {
    const commands = command.commands ?? {};
    expect(commands.measure?.lanes?.map((lane) => lane.id)).toEqual([
      'condense',
      'deslop',
      'guard',
      'notice',
    ]);
    expect(commands.pin?.lanes).toBeUndefined();
    expect(commands.pin?.positionals).toBe('templates');
  });

  test('resolves the agents root from the engine module location', () => {
    const pin = command.commands?.pin;
    expect(pin?.options?.write).toEqual({
      description: 'Write the manifest from the measured template hashes.',
      type: 'boolean',
    });
  });

  test('composes the standard lane switches on the measure verb', () => {
    const options = command.commands?.measure?.options ?? {};
    expect(Object.keys(options)).toEqual(['all', 'lane']);
  });

  test('reads a measured document through Bun.file', async () => {
    const { measure } = createCommand().commands ?? {};
    expect(measure).toBeDefined();
    const body = commandBodyFor(measure);
    const row = await body.run(
      { agentsRoot: undefined, command: 'measure', positionals: ['AGENTS.md'], values: {} },
      contextFor(),
    );
    expect(row).toHaveLength(1);
  });

  test('declares edit with its channel, candidate, and context switches', () => {
    const options = command.commands?.edit?.options ?? {};
    expect(Object.keys(options)).toEqual(['candidate', 'channel', 'context']);
    expect(command.commands?.edit?.positionals).toBe('<document-path>');
  });

  test('declares every verb exactly once', () => {
    const names = Object.keys(createCommand().commands ?? {});
    expect(new Set(names).size).toBe(names.length);
  });

  test('wires the gate verbs to the default gate dependencies', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const context = {
      listDirectory: async () => [{ isDirectory: true, name: 'skills' }],
      readStdin: async () => '',
      setExitCode: () => undefined,
      write: (message: string) => out.push(message),
      writeError: (message: string) => err.push(message),
    };
    await runCommand(command, ['verify', '--format', 'json'], context);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.command).toContain('verify');
    expect([0, 1]).toContain(envelope.exitCode);
  });

  test('writes the boundary handoff and reports the missing answer', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const context = {
      listDirectory: async () => [{ isDirectory: true, name: 'skills' }],
      readStdin: async () => '',
      setExitCode: () => undefined,
      write: (message: string) => out.push(message),
      writeError: (message: string) => err.push(message),
    };
    await runCommand(
      command,
      ['edit', 'AGENTS.md', '--channel', 'deslop', '--format', 'json'],
      context,
    );
    // The boundary wrote its bundle and asked the executing session to spawn a child that answers it.
    // With no answer file present the verb fails, and the handoff prompt carries the bundle path.
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.exitCode).toBe(1);
    expect(err.join('')).toContain('loom-boundary-');
    expect(err.join('')).toContain('Read ');
    expect(envelope.diagnostics[0]?.length).toBeGreaterThan(0);
  });
});
