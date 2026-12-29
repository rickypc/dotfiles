import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realModule from 'node:module';
import * as fc from 'fast-check';
import realParser from 'tree-sitter';
import realGrammars from 'tree-sitter-typescript';
import * as realPacket from '../../../scripts/evals/engine/packet.js';
import * as realReceipt from '../../../scripts/evals/engine/receipt.js';
import * as realContracts from '../../../utils/contracts.js';

mock.module('node:crypto', () => realCrypto);
mock.module('node:module', () => realModule);
mock.module('tree-sitter', () => ({ default: realParser }));
mock.module('tree-sitter-typescript', () => realGrammars);
mock.module('./contracts.js', () => realContracts);
mock.module('../../../scripts/evals/engine/packet.js', () => realPacket);
mock.module('../../../scripts/evals/engine/receipt.js', () => realReceipt);

const {
  declarationOrderCheck,
  declarationOrderDetail,
  fixDeclarationOrder,
  inspectDeclarationOrder,
} = await import('../../../utils/validate/declaration-order.js');

const FILE = '/repo/example.ts';
const names = fc.uniqueArray(fc.stringMatching(/^[a-z]{3,8}$/u), { maxLength: 6, minLength: 1 });
const declarationKind = fc.constantFrom('function', 'type', 'interface', 'const');
const statementFor = (kind: string, name: string): string => {
  if (kind === 'type') {
    return `type T${name} = string;`;
  }
  if (kind === 'interface') {
    return `interface I${name} { value: string }`;
  }
  return kind === 'const' ? `const ${name} = () => 1;` : `function ${name}() { return 1; }`;
};
const source = fc
  .tuple(names, fc.array(declarationKind, { maxLength: 6, minLength: 6 }))
  .map(([list, kinds]) =>
    [
      "import { z } from './z.js';",
      ...list.map((name, index) => statementFor(kinds[index] ?? 'function', name)),
    ].join('\n'),
  );
const sortedLines = (text: string): string[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .sort();

describe('declaration order properties', () => {
  test.each([
    {
      check: (text: string) =>
        expect(fixDeclarationOrder(FILE, fixDeclarationOrder(FILE, text).source).source).toBe(
          fixDeclarationOrder(FILE, text).source,
        ),
      name: 'fixing twice equals fixing once',
    },
    {
      check: (text: string) =>
        expect(
          inspectDeclarationOrder(FILE, fixDeclarationOrder(FILE, text).source).violations,
        ).toEqual([]),
      name: 'a fixed source reports no violations',
    },
    {
      check: (text: string) =>
        expect(sortedLines(fixDeclarationOrder(FILE, text).source)).toEqual(sortedLines(text)),
      name: 'fixing preserves the multiset of non-blank lines',
    },
    {
      check: (text: string) =>
        expect(declarationOrderCheck(FILE, text).status === 'passed').toBe(
          inspectDeclarationOrder(FILE, text).violations.length === 0,
        ),
      name: 'the check passes exactly when there are no violations',
    },
    {
      check: (text: string) =>
        expect(typeof declarationOrderDetail(inspectDeclarationOrder(FILE, text))).toBe('string'),
      name: 'the detail is a string for every report',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(
      fc.property(source, (text) => check(text)),
      { numRuns: 50 },
    );
  });
});
