import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { validReceiptLine } from '../../../scripts/validate/skills.js';

describe('validReceiptLine properties', () => {
  test('reports every count in a passed line', async () => {
    await fc.assert(
      fc.property(
        fc.nat(),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        (skillCount, matrixCount, links, paths) => {
          const line = validReceiptLine({
            matrixCount,
            prose: {
              checkedLocalLinkTargets: links,
              prosePaths: Array.from({ length: paths % 5 }, String),
            },
            skillCount,
          } as never);
          expect(
            line.startsWith(
              `skill-validation: passed - ${skillCount} skills, ${matrixCount} matrix cases`,
            ),
          ).toBe(true);
        },
      ),
    );
  });
});
