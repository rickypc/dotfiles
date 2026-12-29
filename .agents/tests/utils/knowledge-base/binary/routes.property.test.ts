import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { type BinaryKind, routeStagesFor } from '../../../../utils/knowledge-base/binary/routes.js';

const kinds: readonly BinaryKind[] = [
  'asar',
  'dotnet',
  'elf',
  'fat',
  'firmware',
  'generic-binary',
  'hermes',
  'mach-o',
  'pcap',
  'pe',
  'plist',
  'sqlite',
  'text-bundle',
  'wasm',
  'zip',
];
const context = {
  companions: [],
  executableFor: (name: string) => name,
  extractionDirectory: '/out',
  target: '/t/file',
};

describe('routeStagesFor properties', () => {
  test.each([
    {
      check: (kind: BinaryKind) => {
        const first = routeStagesFor(kind).map((stage) => stage.strategy);
        const second = routeStagesFor(kind).map((stage) => stage.strategy);
        return JSON.stringify(first) === JSON.stringify(second);
      },
      name: 'is deterministic',
    },
    {
      check: (kind: BinaryKind) => {
        const strategies = routeStagesFor(kind).map((stage) => stage.strategy);
        return strategies.length > 0 && new Set(strategies).size === strategies.length;
      },
      name: 'gives non-empty stages with unique strategies',
    },
    {
      check: (kind: BinaryKind) =>
        routeStagesFor(kind).every((stage) => stage.spec(context).command !== ''),
      name: 'renders every stage as a command',
    },
  ])('$name over every kind', async ({ check }) => {
    await fc.assert(
      fc.property(fc.constantFrom(...kinds), (kind) => expect(check(kind)).toBe(true)),
    );
  });
});
