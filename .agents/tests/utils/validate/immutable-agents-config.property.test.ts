import { describe, expect, mock, test } from 'bun:test';
import fc from 'fast-check';

mock.module('./contracts.js', () => ({}));
mock.module('./process.js', () => ({}));
const { checkImmutableAgentsConfig, protectedAgentsConfigPaths } = await import(
  '../../../utils/validate/immutable-agents-config.js'
);

const statusCode = fc.constantFrom('M ', 'A ', ' M', 'MM', '??', ' D');
const entry = fc.record({ code: statusCode, path: fc.constantFrom(...protectedAgentsConfigPaths) });
const entries = fc.array(entry, { maxLength: 6 });
const executorFor =
  (stdout: string, code = 0) =>
  async () => ({ code, stderr: '', stdout });
const lineOf = (item: { code: string; path: string }): string => `${item.code} ${item.path}`;
const mutated = (item: { code: string }): boolean => item.code[1] !== ' ';

describe('protected config check properties', () => {
  test('passes exactly when no entry has a worktree mutation', async () => {
    await fc.assert(
      fc.asyncProperty(entries, async (list) => {
        const receipt = await checkImmutableAgentsConfig(
          executorFor(list.map(lineOf).join('\n')),
          '/agents',
        );
        expect(receipt.status === 'passed').toBe(!list.some(mutated));
      }),
    );
  });

  test('the reported paths are the mutated paths in order', async () => {
    await fc.assert(
      fc.asyncProperty(entries, async (list) => {
        const receipt = await checkImmutableAgentsConfig(
          executorFor(list.map(lineOf).join('\n')),
          '/agents',
        );
        expect(receipt.paths).toEqual(list.filter(mutated).map((item) => item.path));
      }),
    );
  });

  test('a git failure always fails and reports the exit code', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ max: 255, min: 1 }), async (code) => {
        const receipt = await checkImmutableAgentsConfig(executorFor('', code), '/agents');
        expect(receipt.status).toBe('failed');
        expect(receipt.detail).toContain(`code ${code}`);
      }),
    );
  });
});
