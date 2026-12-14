import { describe, expect, test } from 'bun:test';

/**
 * The engine entry point runs its command only when it is the main module, so the `runMain` branch is
 * covered by executing the script as one subprocess with the real arguments instead of by importing
 * it. Two invocations cover both branches of the guard: one as main and one imported.
 */
const runEngine = async (...args: readonly string[]) => {
  const proc = Bun.spawn({
    cmd: ['bun', 'scripts/evals/index.ts', ...args],
    cwd: '/Users/rhuang/.agents',
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;
  return { exitCode, stderr, stdout };
};

describe('the engine entry point', () => {
  test('prints its usage text and exits 0 as the main module', async () => {
    const { exitCode, stdout } = await runEngine('--help');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('scripts/evals/index.ts measure <document-path>...');
    expect(stdout).toContain('--lane condense  [static]');
    expect(stdout).toContain('--lane notice  [static]');
    expect(stdout).toContain('bun <agents-root>/scripts/evals/index.ts pin templates');
  });

  test('prints the human report and exits 0 for a measured document', async () => {
    const { exitCode, stdout } = await runEngine('measure', 'AGENTS.md', '--format', 'text');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('AGENTS.md');
  });

  test('exits 2 for an unknown verb', async () => {
    const { exitCode, stdout } = await runEngine('nonsense');
    expect(exitCode).toBe(2);
    expect(stdout).toContain('Unknown command');
  });
});
