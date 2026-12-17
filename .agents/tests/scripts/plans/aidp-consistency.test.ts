import { describe, expect, mock, test } from 'bun:test';
import * as realSteps from '../../../utils/plans/steps.js';
import { stepLine, validPlan } from '../../helper/plan-fixture.js';

// The SUT's only import is the shared step parser; it is registered before the dynamic import and
// every case feeds fixed fixture strings and asserts the returned findings.
mock.module('../../utils/plans/steps.js', () => realSteps);

const { consistencyIssues, itemLines } = await import('../../../scripts/plans/aidp-consistency.js');

const HEADING = /^## \d+\. (.+)$/gmu;

const sectionsOf = (plan: string): Readonly<Record<string, string>> => {
  const marks = [...plan.matchAll(HEADING)];
  return Object.fromEntries(
    marks.map((mark, index) => [
      mark[1] ?? '',
      plan.slice((mark.index ?? 0) + mark[0].length, marks[index + 1]?.index ?? plan.length).trim(),
    ]),
  );
};

const issuesFor = (plan: string): readonly string[] => consistencyIssues(plan, sectionsOf(plan));

const twoLabels = [
  'AIDX final response uses these two labels, in this order:',
  '',
  '1. `Outcome:` one sentence.',
  '2. `Next action:` one decision.',
].join('\n');

const withLabels = validPlan.replace(/- Required labels[\s\S]*$/u, twoLabels);

const s1 = stepLine('S1', ' ');
describe('baseline', () => {
  test('the fixture plan has no finding', () => {
    expect(issuesFor(validPlan)).toEqual([]);
    expect(issuesFor(withLabels)).toEqual([]);
  });

  test('itemLines keeps bullets, numbered items, and table rows only', () => {
    expect(itemLines('- a\n  * b\n1. c\n2) d\n| e | f |\nprose\n||x')).toEqual([
      '- a',
      '* b',
      '1. c',
      '2) d',
      '| e | f |',
    ]);
  });
});

describe('label count', () => {
  test('rejects a word count that differs from the listed labels', () => {
    expect(
      issuesFor(withLabels.replace('deliver the approved change', 'five output labels')),
    ).toEqual(['Plan states five output labels but RIGID OUTPUT SCHEMA lists 2.']);
  });

  test('rejects a digit count and accepts matching word and digit counts', () => {
    expect(
      issuesFor(withLabels.replace('deliver the approved change', 'it has 3 labels')),
    ).toHaveLength(1);
    expect(
      issuesFor(withLabels.replace('deliver the approved change', 'two output labels; 2 labels')),
    ).toEqual([]);
  });

  test('ignores a claim when the schema lists no numbered labels', () => {
    expect(issuesFor(validPlan.replace('deliver the approved change', 'nine labels'))).toEqual([]);
  });
});

describe('exclusion cover', () => {
  test('rejects an Included scope paragraph that names a covered token', () => {
    expect(issuesFor(validPlan.replace('the parser module only', 'edit secrets.env here'))).toEqual(
      ['Included scope names "secrets.env", which Exclusion E-1 excludes.'],
    );
  });

  test('rejects a step whose Target names a covered token', () => {
    expect(
      issuesFor(validPlan.replace(s1, stepLine('S1', ' ', { target: 'rewrite secrets.env' }))),
    ).toEqual(['Workflow step S1 targets "secrets.env", which Exclusion E-1 excludes.']);
  });

  test('accepts a covered token that is only proposed as a diff or kept unchanged', () => {
    expect(
      issuesFor(
        validPlan.replace(s1, stepLine('S1', ' ', { target: 'proposed secrets.env diff' })),
      ),
    ).toEqual([]);
  });

  test('does not match a token embedded inside a longer word', () => {
    expect(
      issuesFor(validPlan.replace(s1, stepLine('S1', ' ', { target: 'my-secrets.envelope' }))),
    ).toEqual([]);
  });
});

describe('count register', () => {
  test('rejects the same noun with two different numbers', () => {
    expect(
      issuesFor(
        validPlan.replace(
          'deliver the approved change',
          '| Count C-1 | widgets = 3 | x |\n| Count C-2 | widgets = 4 | x |',
        ),
      ),
    ).toEqual(['Count register gives "widgets" as both 3 and 4.']);
  });

  test('rejects label and phase counts that differ from the plan', () => {
    expect(
      issuesFor(
        withLabels.replace(
          'deliver the approved change',
          '| `Count C-1` | output labels = 9 | x |',
        ),
      ),
    ).toEqual(['Count register states 9 output labels but the plan holds 2.']);
    expect(
      issuesFor(validPlan.replace('deliver the approved change', 'Count C-2: phases = 5')),
    ).toEqual(['Count register states 5 phases but the plan holds 2.']);
  });

  test('accepts a consistent register including an unbound noun', () => {
    expect(
      issuesFor(
        withLabels.replace(
          'deliver the approved change',
          'Count C-1: output labels = 2\nCount C-2: phases = 2\nCount C-3: widgets = 7\nCount C-4: widgets = 7',
        ),
      ),
    ).toEqual([]);
  });
});

describe('cap arithmetic', () => {
  test('rejects a wrong product', () => {
    expect(issuesFor(validPlan.replace('deliver the approved change', '2 x 3 = 7'))).toEqual([
      'Cap arithmetic 2 x 3 = 7 is wrong; the product is 6.',
    ]);
  });

  test('rejects an execution-section cap with no registered arithmetic', () => {
    expect(
      issuesFor(
        validPlan.replace('Phase inputs: the baseline.', 'Phase inputs: the cap of 9 applies.'),
      ),
    ).toEqual(['Cap of 9 has no matching base x multiplier = cap arithmetic.']);
  });

  test('accepts a cap that matches registered arithmetic and ignores evidence history', () => {
    expect(
      issuesFor(
        validPlan
          .replace('deliver the approved change', '2 x 3 = 6; history ran against a cap of 7.')
          .replace('Phase inputs: the baseline.', 'Phase inputs: the cap of 6 applies.'),
      ),
    ).toEqual([]);
  });
});

describe('evidence stamp', () => {
  const bullet = '- **Verified:** the tree is clean (cmd: git status; out: clean).';

  test.each([
    ['a bare claim', '- The file has 444 lines.'],
    ['a cmd without an out', '- cmd: git status was run.'],
    ['a file path without a line', '- file:src/parser.ts holds it.'],
    ['a word that is not a stamp', '- Verified by reading it (evidence: the test run).'],
  ])('rejects %s', (_name, replacement) => {
    expect(issuesFor(validPlan.replace(bullet, replacement))).toEqual([
      expect.stringContaining('Evidence record bullet lacks a cmd: plus out:'),
    ]);
  });

  test('accepts cmd plus out, file with a line, and receipt stamps, including wrapped bullets', () => {
    expect(
      issuesFor(validPlan.replace(bullet, '- wrapped claim\n  (cmd: git status;\n  out: clean).')),
    ).toEqual([]);
  });

  test('checks the final bullet when the evidence record ends the section', () => {
    expect(
      issuesFor(
        validPlan.replace(
          /\*\*Bounded execution rules\*\*[\s\S]*?\n\n## 2/u,
          '- Bare claim.\n\n## 2',
        ),
      ),
    ).toContainEqual(expect.stringContaining('lacks a cmd'));
  });
});

describe('evidence receipts', () => {
  const repoLine =
    '- **Receipt:** `/knowledge-base find` returned the entry point (receipt: src/parser.ts:12).\n';
  const kbLine =
    '- **Receipt:** `/knowledge-base search` returned no concept (receipt: none found).\n';
  const repoFinding = 'Evidence record must hold a `/knowledge-base find` receipt bullet.';
  const kbFinding = 'Evidence record must hold a `/knowledge-base search` receipt bullet.';

  test.each([
    ['find', repoLine, [repoFinding]],
    ['search', kbLine, [kbFinding]],
  ])('rejects a plan without the %s receipt', (_name, line, findings) => {
    expect(issuesFor(validPlan.replace(line, ''))).toEqual(findings);
  });

  test('reports both findings when neither receipt is present', () => {
    expect(issuesFor(validPlan.replace(repoLine, '').replace(kbLine, ''))).toEqual([
      repoFinding,
      kbFinding,
    ]);
  });

  test('rejects a bullet that names the skill without a receipt stamp', () => {
    expect(
      issuesFor(
        validPlan.replace(
          kbLine,
          '- **Verified:** `/knowledge-base search` was run (cmd: kb search; out: none).\n',
        ),
      ),
    ).toEqual([kbFinding]);
  });

  test('rejects a receipt stamp that names neither skill', () => {
    expect(
      issuesFor(validPlan.replace(kbLine, '- **Receipt:** retrieval ran (receipt: kb ok).\n')),
    ).toEqual([kbFinding]);
  });

  test('accepts wrapped bullets and a skill name in any letter case', () => {
    expect(
      issuesFor(
        validPlan.replace(
          kbLine,
          '- **Receipt:** `/Knowledge-Base search`\n  returned none (receipt: none found).\n',
        ),
      ),
    ).toEqual([]);
  });
});

describe('required blocks', () => {
  test.each([
    ['Prototype record', '**Notes**', 'must contain a **Prototype record** block'],
    ['Impact map', '**Notes**', 'must contain a **Impact map** block'],
  ])('rejects a missing %s block', (name, replacement, reason) => {
    expect(issuesFor(validPlan.replace(`**${name}**`, replacement))).toEqual([
      expect.stringContaining(reason),
    ]);
  });

  test('rejects an empty block and a malformed bullet', () => {
    expect(issuesFor(validPlan.replace(/- Prototype P-1 \|.*\n/u, ''))).toEqual([
      'The Prototype record block lists no bullet.',
    ]);
    expect(issuesFor(validPlan.replace(' | conclusion: bun runs here.', ''))).toEqual([
      expect.stringContaining('Prototype record bullet must read'),
    ]);
    expect(issuesFor(validPlan.replace('| risk: drift ', ''))).toEqual([
      expect.stringContaining('Impact map bullet must read'),
    ]);
  });

  test('accepts the none forms with a reason', () => {
    expect(
      issuesFor(
        validPlan
          .replace(/- Prototype P-1 \|.*\n/u, '- Prototype none | reason: documentation only.\n')
          .replace(/- Consumer: .*\n/u, '- Consumer none | reason: no importer exists.\n'),
      ),
    ).toEqual([]);
  });

  test.each([
    [
      '**Working directory.** `/workspace`',
      '**Working directory.** workspace',
      'Working directory',
    ],
    ['**Final gate.** `bun run test`', '**Final gate.** bun run test', 'Final gate'],
    ['three, then escalate', 'then escalate', 'Repair-attempt cap'],
    ['three, then escalate', 'zero, then escalate', 'Repair-attempt cap'],
    ['three, then escalate', '0, then escalate', 'Repair-attempt cap'],
  ])('rejects a missing %#: %s', (from, to, reason) => {
    expect(issuesFor(validPlan.replace(from, to)).join('\n')).toContain(reason);
  });

  test('accepts a numeric repair cap', () => {
    expect(issuesFor(validPlan.replace('three, then escalate', '2, then escalate'))).toEqual([]);
  });
});

describe('requirement coverage', () => {
  test('rejects a plan with no requirement rows', () => {
    expect(issuesFor(validPlan.replace(/- Requirement R-\d.*\n/gu, '')).join('\n')).toContain(
      'must list at least one Requirement R-n row',
    );
  });

  test('rejects a requirement missing a cell', () => {
    expect(issuesFor(validPlan.replace(' | must-not: crash', ''))).toEqual([
      'Requirement R-1 lacks the must-not: cell.',
    ]);
  });

  test('rejects an unmapped requirement and a Maps id no row declares', () => {
    expect(issuesFor(validPlan.replaceAll(' | R-1 | ', ' | R-9 | '))).toEqual([
      'Requirement R-1 is mapped by no workflow step.',
      'S1 Maps R-9, which no Requirement row declares.',
      'S2 Maps R-9, which no Requirement row declares.',
    ]);
  });
});

describe('verification items', () => {
  test('rejects an item with no id and an item naming an undeclared id', () => {
    expect(
      issuesFor(validPlan.replace('- Objective: R-1 holds when S2 passes.', '- Objective holds.')),
    ).toEqual(['Verification item names no R-n or S-n id: "- Objective holds."']);
    expect(
      issuesFor(validPlan.replace('S3 and S4 sanitize once', 'S3 and S9 sanitize once')),
    ).toEqual(['Verification item names S9, which the plan does not declare.']);
  });
});

describe('sanitizer and final gate steps', () => {
  const dry = stepLine('S3', ' ', {
    cmd: 'run bun scripts/sanitize-hidden.ts .',
    dep: 'S2',
    maps: 'none',
    target: 'working tree',
  });
  const write = stepLine('S4', ' ', {
    cmd: 'run bun scripts/sanitize-hidden.ts . --write',
    dep: 'S3',
    maps: 'none',
    target: 'working tree',
  });

  test('rejects a plan with no sanitizer dry run', () => {
    expect(
      issuesFor(validPlan.replace(dry, stepLine('S3', ' ', { dep: 'S2', maps: 'none' }))),
    ).toEqual(['Workflow must contain the sanitizer dry run as a run step of sanitize-hidden.ts.']);
  });

  test('rejects a missing write pass and a wrong final-gate step', () => {
    expect(
      issuesFor(validPlan.replace(write, stepLine('S4', ' ', { dep: 'S3', maps: 'none' }))),
    ).toEqual(['The step after the sanitizer dry run must be the sanitizer --write pass.']);
    expect(
      issuesFor(validPlan.replace('run bun run test', 'run bun test tests/a.test.ts')),
    ).toEqual(['The step after the sanitizer write pass must run the Final gate command.']);
  });

  test('rejects a dry run with nothing after it', () => {
    const tail = validPlan.replace(write, '').replace(/- \[ \] S5 .*\n/u, '');
    expect(issuesFor(tail).join('\n')).toContain('--write pass');
  });

  test('skips the gate comparison when no Final gate is stated', () => {
    const issues = issuesFor(validPlan.replace('**Final gate.** `bun run test`', ''));
    expect(issues).toEqual([
      'TARGET DIRECTIVES must state **Final gate.** as a backticked command.',
    ]);
  });
});

describe('predicted-deviation register', () => {
  test('rejects a plan with no register', () => {
    expect(
      issuesFor(validPlan.replace('| PD-1 | a lint packet appears | apply it once | 1 run |', '')),
    ).toEqual([
      'Plan must declare a Predicted deviations table with PD-n rows in TARGET DIRECTIVES.',
    ]);
  });

  test('rejects an empty cell, a duplicate id, and an unknown reference', () => {
    const plan = validPlan
      .replace(
        '| PD-1 | a lint packet appears | apply it once | 1 run |',
        '| PD-1 | a lint packet appears | apply it once | 1 run |\n| PD-1 | again | respond | 1 |\n| PD-2 | trigger |  | 1 |',
      )
      .replace('deliver the approved change', 'use PD-9 here');
    expect(issuesFor(plan)).toEqual([
      'Predicted deviations id PD-1 is declared more than once.',
      'Predicted deviations row PD-2 has an empty cell.',
      'Plan references PD-9, which the Predicted deviations table does not declare.',
    ]);
  });
});

describe('preflight phase and deliverable criterion', () => {
  test('rejects a plan whose first phase is not a preflight', () => {
    expect(issuesFor(validPlan.replace('Phase 1 - Preflight', 'Phase 1 - Apply'))).toEqual([
      'Phase 1 must be a Preflight phase.',
    ]);
  });

  test('rejects a phase whose completion criteria name no deliverable', () => {
    expect(issuesFor(validPlan.replace(' Deliverable: the change.', ''))).toEqual([
      'Phase 2 completion criteria must state a Deliverable:.',
    ]);
  });

  test('leaves phase findings to the validator when the plan has no phase heading', () => {
    const phaseless = validPlan.replace(/^### Phase \d+ - .+$/gmu, '');
    expect(issuesFor(phaseless).join('\n')).not.toContain('Preflight');
  });
});
