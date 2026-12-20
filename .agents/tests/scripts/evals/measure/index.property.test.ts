import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { measureSkills, renderMeasure } from '../../../../scripts/evals/measure/index.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const noop = async () => undefined;
const dependencies = {
  listSkills: async () => [],
  readBaseline: async () => undefined,
  readDocument: async () => 'document',
  rowsFor: async () => [],
  writeBaseline: noop,
  writeReport: noop,
  writeSignals: noop,
};
describe('measure properties', () => {
  test('measureSkills reports one measurement per skill in input order', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(word), async (skills) => {
        const receipt = await measureSkills(skills, dependencies);
        expect(receipt.skills.map((entry) => entry.skill)).toEqual(skills);
        expect(receipt.ok).toBe(true);
      }),
    );
  });
  test('renderMeasure is deterministic and mentions every skill', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(word),
        fc.constantFrom('train' as const, 'validation' as const),
        async (skills, split) => {
          const receipt = await measureSkills(skills, dependencies, undefined, split);
          expect(renderMeasure(receipt)).toBe(renderMeasure(receipt));
          expect(skills.every((skill) => renderMeasure(receipt).includes(skill))).toBe(true);
        },
      ),
    );
  });
});
