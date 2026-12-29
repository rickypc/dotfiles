import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { parsePlan } from '../../../scripts/knowledge-base/distill-plan.js';

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const headings = [
  'TARGET DIRECTIVES',
  'VARIABLE DEFINITION MATRIX',
  'CHRONOLOGICAL WORKFLOW',
  'TOOL STRATEGY & FALLBACKS',
  'SYSTEMATIC VERIFICATION CHECKLIST',
  'RIGID OUTPUT SCHEMA',
];
const planOf = (title: string, index: string, bodies: readonly string[]): string =>
  [
    '---',
    `title: ${title}`,
    `plan_index: ${index}`,
    '---',
    ...headings.flatMap((heading, position) => [
      `## ${position + 1}. ${heading}`,
      bodies[position] ?? '',
      '',
    ]),
  ].join('\n');
describe('parsePlan properties', () => {
  test('throws only an Error on any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        const error = errorOf(() => parsePlan(text));
        expect(error === undefined || error instanceof Error).toBe(true);
      }),
    );
  });
  test('a plan with the six sections parses back to its title, index and objective', async () => {
    await fc.assert(
      fc.property(
        word,
        word,
        fc.array(word, { maxLength: 6, minLength: 6 }),
        (title, index, bodies) => {
          const plan = parsePlan(planOf(title, index, bodies));
          expect(plan.title).toBe(title);
          expect(plan.planIndex).toBe(index);
          expect(plan.objective).toBe(bodies[0] ?? '');
          expect(plan.headings).toEqual(headings);
        },
      ),
    );
  });
});
