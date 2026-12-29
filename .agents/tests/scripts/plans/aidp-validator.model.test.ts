import { describe, expect, mock, test } from 'bun:test';
import * as realFs from 'node:fs/promises';
import * as realPath from 'node:path';
import * as fc from 'fast-check';
import realMatter from 'gray-matter';
import * as realConsistency from '../../../scripts/plans/aidp-consistency.js';
import * as realCli from '../../../utils/cli/index.js';
import * as realSteps from '../../../utils/plans/steps.js';
import { planPath, stepLine, validPlanLines } from '../../helper/plan-fixture.js';

// Importing the SUT as a module keeps its Bun.argv CLI dispatch inert. Every module the SUT
// imports is registered with its real implementation, and only pure strings are validated, so no
// live filesystem, clock or console is touched.
mock.module('node:fs/promises', () => realFs);
mock.module('node:path', () => realPath);
mock.module('gray-matter', () => ({ default: realMatter }));
mock.module('../utils/cli.js', () => realCli);
mock.module('./aidp-consistency.js', () => realConsistency);
mock.module('../../utils/plans/steps.js', () => realSteps);
const { AidpPlanValidationError, validateAidpPlan } = await import(
  '../../../scripts/plans/aidp-validator.js'
);

const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma'];
const word = fc.constantFrom(...WORDS);
const phrase = fc.array(word, { maxLength: 4, minLength: 1 }).map((list) => list.join(' '));
const runCmd = fc.oneof(
  fc
    .constantFrom('status', 'diff', 'log', 'ls-files', 'rev-parse', 'show')
    .map((sub) => `run git ${sub}`),
  fc.constant('run bun run test'),
  word.map((name) => `run bun test tests/${name}.test.ts`),
  word.map((name) => `run bun scripts/${name}.ts --flag`),
);
const exitClause = fc
  .tuple(
    fc.integer({ max: 255, min: 0 }),
    fc.array(fc.tuple(fc.constantFrom('has', 'lacks'), word), { maxLength: 2 }),
  )
  .map(
    ([code, clauses]) =>
      `exit ${code}${clauses.map(([kind, text]) => `; out ${kind} "${text}"`).join('')}`,
  );
const runPair = fc.tuple(runCmd, exitClause);
const otherPair = fc
  .tuple(fc.constantFrom('skill', 'manual', 'user-run'), phrase, phrase)
  .map(([kind, text, seen]) => [`${kind} ${text}`, `observed: ${seen}`] as const);
const stepFields = fc.record({
  cmdExpect: fc.oneof(runPair, otherPair),
  do: phrase,
  keep: phrase,
  stop: phrase,
  target: phrase,
  why: phrase,
});
type Fields = Record<string, string>;
const issuesOf = (content: string, resume = false): string => {
  try {
    validateAidpPlan(content, planPath, { resume });
  } catch (error) {
    return error instanceof AidpPlanValidationError
      ? error.issues.join('\n')
      : `THROWN ${String(error)}`;
  }
  return '';
};
const lineFor = (
  id: string,
  dep: string,
  generated: {
    cmdExpect: readonly [string, string];
    do: string;
    keep: string;
    stop: string;
    target: string;
    why: string;
  },
  overrides: Fields = {},
): string =>
  stepLine(id, ' ', {
    cmd: generated.cmdExpect[0],
    dep,
    do: generated.do,
    expect: generated.cmdExpect[1],
    keep: generated.keep,
    maps: 'none',
    stop: generated.stop,
    target: generated.target,
    why: generated.why,
    ...overrides,
  });
const property = async <Ts>(arbitrary: fc.Property<Ts>): Promise<void> =>
  await fc.assert(arbitrary, { numRuns: 60 });

const withExtra = (extra: readonly string[]): string => {
  const at = validPlanLines.findIndex((line) => line.startsWith('- [ ] S5 |'));
  return [...validPlanLines.slice(0, at + 1), ...extra, ...validPlanLines.slice(at + 1)].join('\n');
};

describe('valid plans', () => {
  test('a generated chain of valid steps always validates', async () => {
    await property(
      fc.property(fc.array(stepFields, { maxLength: 4, minLength: 1 }), (list) => {
        const extra = list.map((generated, index) =>
          lineFor(`S${index + 6}`, `S${index + 5}`, generated),
        );
        expect(issuesOf(withExtra(extra))).toBe('');
      }),
    );
  });
});

describe('single grammar violations', () => {
  const cases: readonly (readonly [string, (line: string, id: string) => string, string])[] = [
    [
      'missing field',
      (line) => line.split(' | ').slice(0, -3).join(' | '),
      'expected 9 to 11 fields',
    ],
    [
      'bad Cmd kind',
      (line) => line.replace(/\| (run|skill|manual|user-run) /u, '| exec '),
      'Cmd must start with one of',
    ],
    [
      'bad Expect clause',
      (line) => line.replace(/\| (exit \d+|observed: [a-z ]+)(;[^|]*)? \|/u, '| nope |'),
      'Expect of a',
    ],
    [
      'unknown dependency',
      (line) => line.replace(/\| S\d+$/u, '| S99'),
      'does not name an earlier step',
    ],
    [
      'duplicate step id',
      (line, id) => line.replace(`${id} |`, 'S5 |'),
      'duplicates or does not ascend',
    ],
  ];
  test.each(cases)('%s is reported', async (_name, mutate, message) => {
    await property(
      fc.property(stepFields, (generated) => {
        const line = mutate(lineFor('S6', 'S5', generated), 'S6');
        const issues = issuesOf(withExtra([line]));
        expect(issues).toContain(message);
      }),
    );
  });

  const commandCases: readonly (readonly [string, fc.Arbitrary<string>, string])[] = [
    [
      'a bun run script other than test',
      word.map((name) => `run bun run ${name}`),
      'bun run allows only the test script',
    ],
    [
      'a git subcommand outside the list',
      fc
        .constantFrom('push', 'commit', 'reset', 'checkout', 'rebase')
        .map((sub) => `run git ${sub}`),
      'git allows only',
    ],
  ];
  test.each(commandCases)('%s is reported', async (_name, cmd, message) => {
    await property(
      fc.property(stepFields, cmd, (generated, command) => {
        const issues = issuesOf(
          withExtra([lineFor('S6', 'S5', generated, { cmd: command, expect: 'exit 0' })]),
        );
        expect(issues).toContain(message);
      }),
    );
  });
});

describe('content equal to an Object.prototype member name', () => {
  test.each(['valueOf', 'constructor', 'toString', '__proto__'])(
    '%s is returned as a validation result',
    (name) => {
      expect(issuesOf(name)).toContain('Frontmatter must contain exactly');
    },
  );
});
describe('arbitrary input', () => {
  test('validation only returns or throws the validation error for any text', async () => {
    await property(
      fc.property(fc.string(), fc.boolean(), (text, resume) => {
        expect(issuesOf(text, resume)).not.toContain('THROWN');
      }),
    );
  });
  test('validation of text shaped like a plan never throws another error', async () => {
    await property(
      fc.property(fc.array(fc.string(), { maxLength: 8 }), (lines) => {
        const content = [...validPlanLines.slice(0, 40), ...lines].join('\n');
        expect(issuesOf(content)).not.toContain('THROWN');
      }),
    );
  });
});
