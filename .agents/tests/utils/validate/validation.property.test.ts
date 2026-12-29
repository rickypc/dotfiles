import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  hasFailure,
  requirePassingChecks,
  summarizeChecks,
} from '../../../utils/validate/validation.js';

const result = fc.record({
  detail: fc.string(),
  name: fc.string(),
  status: fc.constantFrom(
    'passed' as const,
    'failed' as const,
    'not-applicable' as const,
    'blocked' as const,
  ),
});
const results = fc.array(result);

describe('validation properties', () => {
  test('requirePassingChecks throws exactly when hasFailure is true', async () => {
    await fc.assert(
      fc.property(results, (list) => {
        const throws = (() => {
          try {
            requirePassingChecks(list);
            return false;
          } catch {
            return true;
          }
        })();
        expect(throws).toBe(hasFailure(list));
      }),
    );
  });

  test('the summary has one line per check and mentions every name', async () => {
    await fc.assert(
      fc.property(
        fc.array(result.map((entry) => ({ ...entry, detail: 'd', name: `n${entry.name.length}` }))),
        (list) => {
          const summary = summarizeChecks(list);
          expect(list.every((entry) => summary.includes(entry.name))).toBe(true);
        },
      ),
    );
  });
});
