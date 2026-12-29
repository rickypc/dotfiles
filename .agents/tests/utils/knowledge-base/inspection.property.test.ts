import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';

await import('../../helper/fs-mock.js');
const { knowledgeBaseInspectionCall, parseKnowledgeBaseInspectionJsonl } = await import(
  '../../../utils/knowledge-base/inspection.js'
);
type Operation = ReturnType<typeof parseKnowledgeBaseInspectionJsonl>[number];

const text = fc.stringMatching(/^[a-z][a-z0-9.]{0,10}$/u);
const count = fc.integer({ max: 50, min: 1 });
const operation: fc.Arbitrary<Operation> = fc.oneof(
  fc.constant({ operation: 'schema' } as Operation),
  text.map((path) => ({ operation: 'architecture', path }) as Operation),
  fc.record({
    label: text,
    limit: count,
    namePattern: text,
    operation: fc.constant('search-graph' as const),
  }) as fc.Arbitrary<Operation>,
  text.map((qualifiedName) => ({ operation: 'snippet', qualifiedName }) as Operation),
  fc.record({
    depth: count,
    direction: fc.constantFrom('inbound' as const, 'outbound' as const),
    operation: fc.constant('trace' as const),
    qualifiedName: text,
  }) as fc.Arbitrary<Operation>,
  fc.record({
    limit: count,
    operation: fc.constant('search-code' as const),
    pattern: text,
  }) as fc.Arbitrary<Operation>,
);

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('inspection properties', () => {
  test('JSONL of generated operations parses back equal', async () => {
    await fc.assert(
      fc.property(fc.array(operation, { maxLength: 5, minLength: 1 }), (operations) => {
        expect(
          parseKnowledgeBaseInspectionJsonl(
            operations.map((entry) => JSON.stringify(entry)).join('\n'),
          ),
        ).toEqual(operations);
      }),
    );
  });

  test('every operation renders a backend call for its project', async () => {
    await fc.assert(
      fc.property(text, operation, (project, entry) => {
        const call = knowledgeBaseInspectionCall(project, entry);
        expect(call.tool.length).toBeGreaterThan(0);
        expect(call.args.project).toBe(project);
      }),
    );
  });

  test('any string either parses or throws an Error', async () => {
    await fc.assert(
      fc.property(fc.string(), (source) => {
        const thrown = thrownBy(() => parseKnowledgeBaseInspectionJsonl(source));
        expect(thrown === undefined || thrown instanceof Error).toBe(true);
      }),
    );
  });
});
