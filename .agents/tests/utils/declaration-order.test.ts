import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realModule from 'node:module';
import realParser from 'tree-sitter';
import realGrammars from 'tree-sitter-typescript';
import * as realController from '../../scripts/evals/engine/controller.js';
import * as realPacket from '../../scripts/evals/engine/packet.js';
import * as realReceipt from '../../scripts/evals/engine/receipt.js';
import * as realContracts from '../../utils/contracts.js';

mock.module('node:crypto', () => realCrypto);
mock.module('node:module', () => realModule);
mock.module('tree-sitter', () => ({ default: realParser }));
mock.module('tree-sitter-typescript', () => realGrammars);
mock.module('./contracts.js', () => realContracts);
mock.module('../../scripts/evals/engine/controller.js', () => realController);
mock.module('../../scripts/evals/engine/packet.js', () => realPacket);
mock.module('../../scripts/evals/engine/receipt.js', () => realReceipt);

const {
  declarationOrderCheck,
  evaluateDeclarationOrderLifecycle,
  fixDeclarationOrder,
  inspectDeclarationOrder,
} = await import('../../utils/declaration-order.js');

test('orders types after imports and runtime declarations by dependency then name', () => {
  const report = inspectDeclarationOrder(
    '/repo/example.ts',
    [
      "import { z } from './z.js';",
      'type Zebra = string;',
      'interface Alpha { value: string }',
      'function zebra() { return alpha(); }',
      'const beta = () => alpha();',
      'function alpha() { return z; }',
    ].join('\n'),
  );
  expect(report.blockers).toEqual([]);
  expect(report.groups).toEqual([
    expect.objectContaining({
      currentOrder: ['Zebra', 'Alpha'],
      desiredOrder: ['Alpha', 'Zebra'],
      id: 'types-after-imports',
    }),
    expect.objectContaining({
      currentOrder: ['zebra', 'beta', 'alpha'],
      desiredOrder: ['alpha', 'beta', 'zebra'],
      id: 'runtime-1',
    }),
  ]);
  expect(report.packet).toEqual(
    expect.objectContaining({
      forbiddenActions: expect.arrayContaining([expect.stringContaining('declaration body')]),
      requiredActionGroups: [
        expect.objectContaining({ id: 'types-after-imports' }),
        expect.objectContaining({ id: 'runtime-1' }),
      ],
      state: 'candidate_requested',
    }),
  );
  expect(declarationOrderCheck('/repo/example.ts', 'function alpha() {}')).toEqual({
    detail: 'Top-level declarations are canonical.',
    name: 'declaration-order',
    status: 'passed',
  });
});

test('makes type placement actionable and reports runtime dependency uncertainty', () => {
  const report = inspectDeclarationOrder(
    '/repo/blocked.ts',
    [
      "import { value } from './value.js';",
      'const visible = value;',
      'interface Zeta { value: string }',
      'type Alpha = string;',
      'function alpha(beta: () => void) { beta(); }',
      'function beta() { alpha(beta); }',
    ].join('\n'),
  );
  expect(report.blockers).toEqual(['Runtime declaration alpha shadows sortable names: beta.']);
  expect(report.packet).toEqual(
    expect.objectContaining({
      forbiddenActions: [
        'Do not change a declaration body, signature, comments, imports, or exports.',
        'Do not move a declaration across a reported barrier or blocked group.',
        'Do not add, remove, rename, or merge declarations.',
      ],
      intentId: expect.stringContaining('declaration-order-'),
      knownUserQuestions: [],
      nextPhase: 'candidate',
      packetFingerprint: expect.stringContaining(''),
      packetId: expect.stringContaining('declaration-order-'),
      requiredActionGroups: [
        {
          allowedPaths: ['/repo/blocked.ts'],
          id: 'types-after-imports',
          requiredAssertionIds: ['declaration-order:types-after-imports'],
          title: 'Reorder types declarations as Alpha, Zeta.',
        },
      ],
      state: 'candidate_requested',
    }),
  );
  expect(
    declarationOrderCheck(
      '/repo/blocked.ts',
      [
        "import { value } from './value.js';",
        'const visible = value;',
        'interface Zeta { value: string }',
        'type Alpha = string;',
      ].join('\n'),
    ),
  ).toEqual(
    expect.objectContaining({
      detail: expect.stringContaining('types-after-imports must be Alpha, Zeta'),
      status: 'failed',
    }),
  );
  expect(
    declarationOrderCheck('/repo/blocked.ts', 'function zebra() {}\nfunction alpha() {}'),
  ).toEqual(
    expect.objectContaining({
      detail: expect.stringContaining('runtime-1 must be alpha, zebra'),
      status: 'failed',
    }),
  );
});

test('recognizes typed arrow functions without comment-defined sections', () => {
  const report = inspectDeclarationOrder(
    '/repo/sections.ts',
    [
      "import { value } from './value.js';",
      '',
      'export const indexIsReady = (output: string): boolean => output.length > 0;',
      'const outputFor = (stdout: string, stderr: string): string => [stdout, stderr].join();',
      'const alpha = (): string => { if (zebra()) return value; return value; };',
      'const zebra = (): string => value;',
      'export const assertAllowed = (path: string): void => { canonicalPath(path); };',
      "const canonicalPath = (path: string): string => path.replace(/\\/$/u, '');",
      'export const repoSearchOutputHasMatches = (): string => value;',
    ].join('\n'),
  );
  expect(report.groups).toEqual([
    expect.objectContaining({
      currentOrder: [
        'indexIsReady',
        'outputFor',
        'alpha',
        'zebra',
        'assertAllowed',
        'canonicalPath',
        'repoSearchOutputHasMatches',
      ],
      desiredOrder: [
        'canonicalPath',
        'assertAllowed',
        'indexIsReady',
        'outputFor',
        'repoSearchOutputHasMatches',
        'zebra',
        'alpha',
      ],
    }),
  ]);
  expect(report.packet).toEqual(
    expect.objectContaining({
      requiredActionGroups: expect.arrayContaining([
        expect.objectContaining({
          title: expect.stringContaining('runtime declarations'),
        }),
      ]),
    }),
  );
});

test('parses TSX, preserves comments as source trivia, and blocks syntax errors', () => {
  const tsx = inspectDeclarationOrder(
    '/repo/component.tsx',
    [
      '// documents beta',
      // biome-ignore lint/security/noSecrets: deterministic test or regex fixture content, not a credential
      'const beta = () => <div>{alpha()}</div>;',
      'const alpha = () => <span />;',
    ].join('\n'),
  );
  expect(tsx.groups[0]).toEqual(expect.objectContaining({ desiredOrder: ['alpha', 'beta'] }));
  expect(tsx.groups[0]?.items[0]?.start).toBe(0);
  expect(inspectDeclarationOrder('/repo/broken.ts', 'const = ;').blockers).toEqual([
    'Source contains syntax errors; declaration order was not evaluated.',
  ]);
  expect(
    inspectDeclarationOrder(
      '/repo/module.js',
      'function zebra() { return alpha(); }\nfunction alpha() {}',
    ).groups[0],
  ).toEqual(expect.objectContaining({ desiredOrder: ['alpha', 'zebra'] }));
});

test('applies only safe type and runtime declaration moves idempotently', () => {
  const source = [
    "import { value } from './value.js';",
    'const runtime = value;',
    '// Beta docs',
    'type Beta = string;',
    'interface Alpha { value: string }',
    'function zebra() { return alpha(); }',
    'function alpha() { return value; }',
  ].join('\n');
  const fixed = fixDeclarationOrder('/repo/fix.ts', source);
  expect(fixed.changed).toBe(true);
  expect(fixed.report).toEqual(expect.objectContaining({ blockers: [], violations: [] }));
  expect(fixed.source).toContain('// Beta docs\ntype Beta = string;');
  expect(fixed.source.indexOf('interface Alpha')).toBeLessThan(fixed.source.indexOf('type Beta'));
  expect(fixed.source.indexOf('function alpha')).toBeLessThan(
    fixed.source.indexOf('function zebra'),
  );
  expect(fixDeclarationOrder('/repo/fix.ts', fixed.source)).toEqual(
    expect.objectContaining({ changed: false, source: fixed.source }),
  );
  expect(
    fixDeclarationOrder(
      '/repo/types.ts',
      "import { value } from './value.js';\ntype Zebra = typeof value;\ninterface Alpha {}",
    ).source,
  ).toBe("import { value } from './value.js';\ninterface Alpha {}\ntype Zebra = typeof value;");
  expect(
    fixDeclarationOrder(
      '/repo/no-import.ts',
      'const value = 1;\ntype Zebra = number;\ninterface Alpha {}',
    ).source.trim(),
  ).toBe('const value = 1;\ninterface Alpha {}\ntype Zebra = number;');
  const interleavedTypes = fixDeclarationOrder(
    '/repo/interleaved.ts',
    [
      "import { value } from './value.js';",
      'interface Zebra { value: string }',
      'const runtime = value;',
      'interface Alpha { value: string }',
    ].join('\n'),
  );
  expect(interleavedTypes).toEqual(
    expect.objectContaining({
      changed: true,
      report: expect.objectContaining({ blockers: [], violations: [] }),
      source: [
        "import { value } from './value.js';",
        'interface Alpha { value: string }',
        'const runtime = value;',
        'interface Zebra { value: string }',
      ].join('\n'),
    }),
  );
  expect(
    fixDeclarationOrder(
      '/repo/two-groups.ts',
      'function zebra() {}\nfunction alpha() {}\nconst boundary = 1;\nfunction delta() {}\nfunction charlie() {}',
    ).source,
  ).toContain(
    'function alpha() {}\n\nfunction zebra() {}\nconst boundary = 1;\nfunction charlie() {}\n\nfunction delta() {}',
  );
  const scriptLike = fixDeclarationOrder(
    '/repo/script.ts',
    [
      'interface Entry { readonly name: string }',
      '',
      'export const run = (): string => usage();',
      '',
      "export const usage = (): string => 'Usage';",
      '',
      'const boundary = 1;',
    ].join('\n'),
  );
  expect(scriptLike.report).toEqual(expect.objectContaining({ blockers: [], violations: [] }));
  expect(scriptLike.source).toContain(
    "export const usage = (): string => 'Usage';\n\nexport const run = (): string => usage();",
  );
  expect(scriptLike.source).toContain('interface Entry { readonly name: string }');
  expect(
    fixDeclarationOrder(
      '/repo/blocked.ts',
      'function beta() { return alpha(); }\nfunction alpha() { return beta(); }',
    ),
  ).toEqual(
    expect.objectContaining({
      changed: false,
      source: 'function beta() { return alpha(); }\nfunction alpha() { return beta(); }',
    }),
  );
});

test('rejects a reorder when the source-preservation guard fails', () => {
  const source = 'function zebra() {}\nfunction alpha() {}';
  const fixed = fixDeclarationOrder('/repo/guard.ts', source, () => false);
  expect(fixed).toEqual(expect.objectContaining({ changed: false, source }));
  expect(fixed.report.blockers).toContain(
    'Automatic reorder rejected because top-level source statements changed.',
  );
});

test('covers type group placement hoisting and zero-import fallbacks', () => {
  const noImportSource = 'type Zebra = number;\ntype Alpha = string;';
  const noImportFixed = fixDeclarationOrder('/repo/no-imports-coverage.ts', noImportSource);

  expect(noImportFixed.changed).toBe(true);
  expect(noImportFixed.source).toBe('type Alpha = string;\ntype Zebra = number;');

  const placementSource = [
    "import { value } from './value.js';",
    'function run() { return 1; }',
    'type Gamma = number;',
    'type Beta = string;',
  ].join('\n');

  const placementFixed = fixDeclarationOrder('/repo/hoist-placement.ts', placementSource);
  expect(placementFixed.changed).toBe(true);
  expect(placementFixed.source).toContain('type Beta = string;\n\ntype Gamma = number;');
});

test('does not reorder dependency cycles or declarations separated by barriers', () => {
  const cycle = inspectDeclarationOrder(
    '/repo/cycle.ts',
    'function beta() { return alpha(); }\nfunction alpha() { return beta(); }',
  );
  const separated = inspectDeclarationOrder(
    '/repo/separated.ts',
    'function zebra() {}\nexport const value = 1;\nfunction alpha() {}',
  );
  expect(cycle.blockers).toEqual(['Runtime declaration dependencies contain a cycle.']);
  expect(
    declarationOrderCheck(
      '/repo/cycle.ts',
      'function beta() { return alpha(); }\nfunction alpha() { return beta(); }',
    ),
  ).toEqual(
    expect.objectContaining({
      detail: expect.stringContaining('Not reordered'),
      status: 'blocked',
    }),
  );
  expect(separated.groups).toEqual([]);
});

test('does not reorder duplicate runtime declaration names', () => {
  const report = inspectDeclarationOrder(
    '/repo/duplicate.ts',
    'function alpha() {}\nfunction alpha() {}',
  );
  expect(report.blockers).toEqual(['Runtime declarations have duplicate names.']);
});

test('ignores comments and escaped strings while detecting local shadowing', () => {
  const report = inspectDeclarationOrder(
    '/repo/trivia.ts',
    [
      '// comment',
      'function alpha() {',
      "  const quote = '\\\\';",
      '  /* another comment */',
      '  const beta = () => undefined;',
      '  return beta();',
      '}',
      'function beta() {}',
    ].join('\n'),
  );
  expect(report.blockers).toEqual(['Runtime declaration alpha shadows sortable names: beta.']);
});

test('detects nested function declarations that shadow sortable names', () => {
  const report = inspectDeclarationOrder(
    '/repo/nested.ts',
    [
      'function alpha() { function beta() { return 1; } return beta(); }',
      'function beta() { return 2; }',
    ].join('\n'),
  );
  expect(report.blockers).toEqual(['Runtime declaration alpha shadows sortable names: beta.']);
});

test('ignores declarations without a sortable name', () => {
  expect(
    inspectDeclarationOrder(
      '/repo/default.ts',
      'export default function () {}\nfunction alpha() {}',
    ).groups,
  ).toEqual([]);
});

test('uses the shared evidence controller for baseline, candidate, and challenge', () => {
  const baselineReport = inspectDeclarationOrder(
    '/repo/order.ts',
    'function zebra() {}\nfunction alpha() {}',
  );
  const candidateReport = inspectDeclarationOrder(
    '/repo/order.ts',
    'function alpha() {}\nfunction zebra() {}',
  );
  const matrixFingerprint = 'declaration-order-matrix';
  expect(
    evaluateDeclarationOrderLifecycle({
      baselineSourceFingerprint: baselineReport.sourceFingerprint,
      matrixFingerprint,
      phase: 'baseline',
      report: baselineReport,
    }),
  ).toEqual(
    expect.objectContaining({
      decision: expect.objectContaining({ nextStep: 'candidate' }),
      receipt: expect.objectContaining({ state: 'baseline_recorded' }),
    }),
  );
  expect(
    evaluateDeclarationOrderLifecycle({
      baselineSourceFingerprint: baselineReport.sourceFingerprint,
      matrixFingerprint,
      phase: 'candidate',
      report: candidateReport,
    }),
  ).toEqual(
    expect.objectContaining({
      decision: expect.objectContaining({ nextStep: 'challenge' }),
      receipt: expect.objectContaining({ state: 'candidate_submitted' }),
    }),
  );
  expect(
    evaluateDeclarationOrderLifecycle({
      baselineSourceFingerprint: baselineReport.sourceFingerprint,
      matrixFingerprint,
      phase: 'challenge',
      report: candidateReport,
    }),
  ).toEqual(
    expect.objectContaining({
      decision: expect.objectContaining({ nextStep: 'accept' }),
      receipt: expect.objectContaining({ state: 'challenge_checked' }),
    }),
  );
  expect(
    evaluateDeclarationOrderLifecycle({
      baselineSourceFingerprint: baselineReport.sourceFingerprint,
      matrixFingerprint,
      phase: 'candidate',
      report: inspectDeclarationOrder(
        '/repo/cycle.ts',
        'function beta() { return alpha(); }\nfunction alpha() { return beta(); }',
      ),
    }),
  ).toEqual(
    expect.objectContaining({
      decision: expect.objectContaining({ nextStep: 'repair' }),
    }),
  );
  expect(
    evaluateDeclarationOrderLifecycle({
      baselineSourceFingerprint: baselineReport.sourceFingerprint,
      matrixFingerprint,
      phase: 'candidate',
      report: inspectDeclarationOrder(
        '/repo/cycle.ts',
        'function beta() { return alpha(); }\nfunction alpha() { return beta(); }',
      ),
    }),
  ).toEqual(expect.objectContaining({ receipt: expect.objectContaining({}) }));
});

test('records baseline ordering facts without an action packet for a canonical source', () => {
  const cleanReport = inspectDeclarationOrder(
    '/repo/clean.ts',
    'function alpha() {}\nfunction zebra() {}',
  );
  expect(cleanReport.packet).toBeUndefined();
  const result = evaluateDeclarationOrderLifecycle({
    baselineSourceFingerprint: cleanReport.sourceFingerprint,
    matrixFingerprint: 'declaration-order-matrix',
    phase: 'baseline',
    report: cleanReport,
  });
  expect(result.receipt.state).toBe('baseline_recorded');
  expect(result.receipt.checks[0]).toEqual(
    expect.objectContaining({
      detail: 'Ordering facts recorded; no action packet is required.',
      name: 'declaration-order-facts',
      status: 'passed',
    }),
  );
});

test('leaves an already-ordered runtime group untouched while reordering a violating group', () => {
  const fixed = fixDeclarationOrder(
    '/repo/mixed-groups.ts',
    [
      'function zebra() { return alpha(); }',
      'function alpha() { return 1; }',
      'const boundary = 1;',
      'function charlie() {}',
      'function delta() {}',
    ].join('\n'),
  );
  expect(fixed.changed).toBe(true);
  expect(fixed.report).toEqual(expect.objectContaining({ blockers: [], violations: [] }));
  expect(fixed.source).toBe(
    'function alpha() { return 1; }\n\nfunction zebra() { return alpha(); }\nconst boundary = 1;\nfunction charlie() {}\nfunction delta() {}',
  );
});
