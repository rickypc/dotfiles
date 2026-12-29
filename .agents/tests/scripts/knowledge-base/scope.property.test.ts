import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { assertDestinationScope, scopeOfPath } from '../../../scripts/knowledge-base/scope.js';

const segment = fc.stringMatching(/^[A-Za-z0-9._]{1,8}$/u);
const absolute = fc
  .array(segment, { maxLength: 5, minLength: 1 })
  .map((parts) => `/${parts.join('/')}`);
describe('scope properties', () => {
  test('scopeOfPath has no slash and is deterministic', async () => {
    await fc.assert(
      fc.property(absolute, (path) => {
        expect(scopeOfPath(path)).not.toContain('/');
        expect(scopeOfPath(path)).toBe(scopeOfPath(path));
      }),
    );
  });
  test('scopeOfPath is injective on distinct absolute paths without hyphens', async () => {
    await fc.assert(
      fc.property(absolute, absolute, (left, right) => {
        fc.pre(left !== right);
        expect(scopeOfPath(left)).not.toBe(scopeOfPath(right));
      }),
    );
  });
  test.each([
    { name: 'shared', pick: () => 'shared' },
    { name: 'the project scope', pick: (scope: string) => scope },
  ])('assertDestinationScope accepts $name', async ({ pick }) => {
    await fc.assert(
      fc.property(segment, segment, (scope, file) =>
        expect(() =>
          assertDestinationScope(
            `${pick(scope)}/${file}`,
            { cwd: '/c', projectRoot: '/c', scope },
            undefined,
          ),
        ).not.toThrow(),
      ),
    );
  });
  test('assertDestinationScope rejects any other scope', async () => {
    await fc.assert(
      fc.property(segment, segment, (scope, file) =>
        expect(() =>
          assertDestinationScope(
            `other-${scope}/${file}`,
            { cwd: '/c', projectRoot: '/c', scope },
            undefined,
          ),
        ).toThrow(),
      ),
    );
  });
});
