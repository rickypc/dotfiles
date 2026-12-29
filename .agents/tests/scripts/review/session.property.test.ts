import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { reviewSessionPath, sessionKeyOf } from '../../../scripts/review/session.js';

const env = fc.record({
  DSH_SESSION_ID: fc.option(fc.string(), { nil: undefined }),
  TRIAGE_REVIEW_SESSION: fc.option(fc.string(), { nil: undefined }),
});
describe('session properties', () => {
  test('sessionKeyOf is deterministic and path-safe', async () => {
    await fc.assert(
      fc.property(env, (source) => {
        const key = sessionKeyOf(source);
        expect(sessionKeyOf(source)).toBe(key);
        expect(key).toMatch(/^[a-z0-9-]+$/u);
      }),
    );
  });
  test('reviewSessionPath stays under the temporary root', async () => {
    await fc.assert(
      fc.property(env, (source) => {
        const path = reviewSessionPath(sessionKeyOf(source), '/tmp-root');
        expect(path.startsWith('/tmp-root/')).toBe(true);
        expect(path.slice('/tmp-root/'.length)).not.toContain('/');
      }),
    );
  });
});
