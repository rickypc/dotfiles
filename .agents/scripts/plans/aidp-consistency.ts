import { type PlanStep, parseWorkflowSteps } from '../../utils/plans/steps.js';

interface Exclusion {
  readonly id: string;
  readonly tokens: readonly string[];
}

interface PhaseBlock {
  readonly name: string;
  readonly number: number;
  readonly text: string;
}

export type PlanSections = Readonly<Record<string, string>>;

export const itemLines = (section: string): readonly string[] =>
  section
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => ITEM_LINE.test(line));

const NUMBER_WORDS: readonly string[] = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];

const LABEL_CLAIM = new RegExp(
  `\\b(\\d+|${NUMBER_WORDS.join('|')})\\s+(?:output\\s+)?labels\\b`,
  'giu',
);
const OUTPUT_LABEL_ROW = /^\s*\d+\.\s+`[^`]+:`/u;
const EXCLUSION_ROW = /Exclusion\s+(E-\d+)\s*\|\s*covers:\s*([^|\n]+)\|/giu;
const INCLUDED_SCOPE = /\*\*Included scope\.?\*\*([\s\S]*?)(?:\n\s*\n|$)/iu;
const READ_ONLY_TARGET = /\b(?:proposed|diff|read-only|report|preview|unchanged|hash)\b/iu;
const COUNT_ROW = /Count\s+C-\d+`?\s*[|:]\s*([A-Za-z][A-Za-z ]*?)\s*=\s*(\d+)/giu;
const CAP_ARITHMETIC = /(\d+)\s*x\s*(\d+)\s*=\s*(\d+)/giu;
const CAP_CLAIM = /\bcap of (\d+)\b/giu;
const WORKING_DIRECTORY = /\*\*Working directory\.?\*\*\s*`\/[^`\n]+`/u;
const FINAL_GATE = /\*\*Final gate\.?\*\*\s*`([^`\n]+)`/u;
const REPAIR_CAP = /Repair-attempt cap[^:\n]*:\s*([A-Za-z0-9]+)/iu;
const PROTOTYPE_BULLET =
  /^- Prototype (?:P-\d+ \|.*\bcmd:.*\bout:.*\bconclusion:|none \| reason: \S)/u;
const IMPACT_BULLET = /^- Consumer(?::.*\| risk:.*\| proof:|\s+none \| reason: \S)/u;
const REQUIREMENT_ROW = /Requirement\s+(R-\d+)\s*\|([^\n]*)/gu;
const REQUIREMENT_CELLS = ['actor/trigger:', 'result:', 'must-not:', 'proof:'] as const;
const REQUIREMENT_ID = /^R-\d+$/u;
const VERIFICATION_ID = /\b(?:R-\d+|S[1-9]\d*)\b/gu;
const SANITIZER = /\bsanitize-hidden\.ts\b/u;
const WRITE_FLAG = /--write\b/u;
const FILE_STAMP = /\bfile:[^\s:]+:\d+/iu;
const ITEM_LINE = /^[-*+]\s+|^\d+[.)]\s+|^\|[^|]/u;
const REGISTER_ROW = /^\|\s*(PD-\d+)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|\s*$/gmu;
const REGISTER_REFERENCE = /\bPD-\d+\b/gu;
const PHASE_HEADER = /^### Phase (\d+) - (.+)$/gmu;

const blockBullets = (target: string, name: string): readonly string[] | undefined => {
  const block = new RegExp(
    `\\*\\*${name}[^\\n]*\\n([\\s\\S]*?)(?=\\n\\*\\*[^\\n]+\\*\\*|$)`,
    'u',
  ).exec(target);
  return block === null
    ? undefined
    : (block[1] ?? '')
        .split(/\n(?=- )/u)
        .map((bullet) => bullet.trim().replace(/\s*\n\s*/gu, ' '))
        .filter((bullet) => bullet.startsWith('- '));
};

const capIssues = (body: string, execution: string): readonly string[] => {
  const registered = new Set<number>();
  const issues: string[] = [];
  for (const match of body.matchAll(CAP_ARITHMETIC)) {
    const product = Number(match[1]) * Number(match[2]);
    if (product === Number(match[3])) {
      registered.add(product);
    } else {
      issues.push(`Cap arithmetic ${match[0]} is wrong; the product is ${product}.`);
    }
  }
  for (const match of execution.matchAll(CAP_CLAIM)) {
    if (!registered.has(Number(match[1]))) {
      issues.push(`Cap of ${match[1]} has no matching base x multiplier = cap arithmetic.`);
    }
  }
  return issues;
};

const countedActual = (noun: string, labels: number, phases: number): number | undefined => {
  if (/\blabels?\b/u.test(noun)) {
    return labels;
  }
  return /\bphases?\b/u.test(noun) ? phases : undefined;
};

const countIssues = (body: string, labels: number, phases: number): readonly string[] => {
  const seen = new Map<string, number>();
  const issues: string[] = [];
  for (const match of body.matchAll(COUNT_ROW)) {
    const noun = match[1].trim().toLowerCase();
    const value = Number(match[2]);
    const previous = seen.get(noun);
    if (previous !== undefined && previous !== value) {
      issues.push(`Count register gives "${noun}" as both ${previous} and ${value}.`);
    }
    seen.set(noun, value);
    const actual = countedActual(noun, labels, phases);
    if (actual !== undefined && actual !== value) {
      issues.push(`Count register states ${value} ${noun} but the plan holds ${actual}.`);
    }
  }
  return issues;
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

const coveredToken = (text: string, exclusion: Exclusion): string | undefined =>
  exclusion.tokens.find((token) =>
    new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(token)}(?![A-Za-z0-9_])`, 'iu').test(text),
  );

const hasStamp = (bullet: string): boolean =>
  (/\bcmd:/iu.test(bullet) && /\bout:/iu.test(bullet))
  || FILE_STAMP.test(bullet)
  || /\breceipt:/iu.test(bullet);

const RECEIPT_SKILLS = ['/knowledge-base find', '/knowledge-base search'] as const;

const evidenceIssues = (target: string): readonly string[] => {
  const bullets = blockBullets(target, 'Evidence record');
  if (bullets === undefined) {
    return [];
  }
  const stamps = bullets
    .filter((bullet) => !hasStamp(bullet))
    .map(
      (bullet) =>
        `Evidence record bullet lacks a cmd: plus out:, file:path:line, or receipt: stamp: "${bullet.slice(0, 60)}"`,
    );
  const receipts = RECEIPT_SKILLS.filter(
    (skill) => !bullets.some((bullet) => new RegExp(`${skill}\\b.*\\breceipt:`, 'iu').test(bullet)),
  ).map((skill) => `Evidence record must hold a \`${skill}\` receipt bullet.`);
  return [...stamps, ...receipts];
};

const listOf = (value: string | undefined): readonly string[] =>
  (value ?? '').split(',').map((entry) => entry.trim());

const mapsOf = (step: PlanStep): readonly string[] =>
  listOf(step.fields.Maps).filter((entry) => REQUIREMENT_ID.test(entry));

const outputLabels = (output: string): number =>
  output.split('\n').filter((line) => OUTPUT_LABEL_ROW.test(line)).length;

const parseExclusions = (target: string): readonly Exclusion[] =>
  [...target.matchAll(EXCLUSION_ROW)].map((match) => ({
    id: match[1],
    tokens: match[2]
      .split(',')
      .map((token) => token.trim())
      .filter((token) => token.length > 0),
  }));

const exclusionIssues = (target: string, steps: readonly PlanStep[]): readonly string[] => {
  const scope = INCLUDED_SCOPE.exec(target)?.[1] ?? '';
  return parseExclusions(target).flatMap((exclusion) => {
    const scopeToken = coveredToken(scope, exclusion);
    const issues = scopeToken
      ? [`Included scope names "${scopeToken}", which Exclusion ${exclusion.id} excludes.`]
      : [];
    for (const step of steps) {
      const field = step.fields.Target ?? '';
      const token = coveredToken(field, exclusion);
      if (token && !READ_ONLY_TARGET.test(field)) {
        issues.push(
          `Workflow step ${step.id} targets "${token}", which Exclusion ${exclusion.id} excludes.`,
        );
      }
    }
    return issues;
  });
};

const phaseBlocks = (workflow: string): readonly PhaseBlock[] => {
  const headers = [...workflow.matchAll(PHASE_HEADER)];
  return headers.map((header, index) => ({
    name: header[2],
    number: Number(header[1]),
    text: workflow.slice(
      (header.index ?? 0) + header[0].length,
      headers[index + 1]?.index ?? workflow.length,
    ),
  }));
};

const phaseIssues = (blocks: readonly PhaseBlock[]): readonly string[] => {
  if (blocks.length === 0) {
    return [];
  }
  const issues = /\bpreflight\b/iu.test(blocks[0].name)
    ? []
    : ['Phase 1 must be a Preflight phase.'];
  for (const block of blocks) {
    if (!/\bDeliverable:/u.test(block.text)) {
      issues.push(`Phase ${block.number} completion criteria must state a Deliverable:.`);
    }
  }
  return issues;
};

const registerIssues = (body: string, target: string): readonly string[] => {
  const rows = [...target.matchAll(REGISTER_ROW)];
  if (rows.length === 0) {
    return ['Plan must declare a Predicted deviations table with PD-n rows in TARGET DIRECTIVES.'];
  }
  const declared = new Set<string>();
  const issues: string[] = [];
  for (const row of rows) {
    if (declared.has(row[1])) {
      issues.push(`Predicted deviations id ${row[1]} is declared more than once.`);
    }
    declared.add(row[1]);
    if ([row[2], row[3], row[4]].some((cell) => cell.trim().length === 0)) {
      issues.push(`Predicted deviations row ${row[1]} has an empty cell.`);
    }
  }
  const unknown = new Set(
    [...body.matchAll(REGISTER_REFERENCE)]
      .map((match) => match[0])
      .filter((id) => !declared.has(id)),
  );
  for (const id of unknown) {
    issues.push(`Plan references ${id}, which the Predicted deviations table does not declare.`);
  }
  return issues;
};

const requirementIssues = (
  rows: readonly RegExpExecArray[],
  steps: readonly PlanStep[],
): readonly string[] => {
  if (rows.length === 0) {
    return ['TARGET DIRECTIVES must list at least one Requirement R-n row.'];
  }
  const mapped = new Set(steps.flatMap(mapsOf));
  const declared = new Set(rows.map((row) => row[1]));
  return [
    ...rows.flatMap((row) =>
      REQUIREMENT_CELLS.filter((cell) => !(row[2] ?? '').includes(cell)).map(
        (cell) => `Requirement ${row[1]} lacks the ${cell} cell.`,
      ),
    ),
    ...rows
      .filter((row) => !mapped.has(row[1] ?? ''))
      .map((row) => `Requirement ${row[1]} is mapped by no workflow step.`),
    ...steps.flatMap((step) =>
      mapsOf(step)
        .filter((id) => !declared.has(id))
        .map((id) => `${step.id} Maps ${id}, which no Requirement row declares.`),
    ),
  ];
};

const sanitizerIssues = (
  steps: readonly PlanStep[],
  finalGate: string | undefined,
): readonly string[] => {
  const dry = steps.findIndex(
    (step) => step.kind === 'run' && SANITIZER.test(step.command) && !WRITE_FLAG.test(step.command),
  );
  if (dry < 0) {
    return ['Workflow must contain the sanitizer dry run as a run step of sanitize-hidden.ts.'];
  }
  const write = steps[dry + 1];
  const gate = steps[dry + 2];
  const issues: string[] = [];
  if (write === undefined || !SANITIZER.test(write.command) || !WRITE_FLAG.test(write.command)) {
    issues.push('The step after the sanitizer dry run must be the sanitizer --write pass.');
  }
  if (finalGate !== undefined && gate?.command !== finalGate) {
    issues.push('The step after the sanitizer write pass must run the Final gate command.');
  }
  return issues;
};

const shapedBlock = (
  target: string,
  name: string,
  shape: RegExp,
  hint: string,
): readonly string[] => {
  const bullets = blockBullets(target, name);
  if (bullets === undefined) {
    return [`TARGET DIRECTIVES must contain a **${name}** block.`];
  }
  if (bullets.length === 0) {
    return [`The ${name} block lists no bullet.`];
  }
  return bullets
    .filter((bullet) => !shape.test(bullet))
    .map((bullet) => `${name} bullet must read ${hint}: "${bullet.slice(0, 60)}"`);
};

const toCount = (token: string): number => {
  const numeric = Number(token);
  return Number.isInteger(numeric) ? numeric : NUMBER_WORDS.indexOf(token.toLowerCase());
};

const labelCountIssues = (body: string, labels: number): readonly string[] => {
  if (labels === 0) {
    return [];
  }
  return [...body.matchAll(LABEL_CLAIM)]
    .filter((match) => toCount(match[1]) !== labels)
    .map(
      (match) => `Plan states ${match[1]} output labels but RIGID OUTPUT SCHEMA lists ${labels}.`,
    );
};

const lineIssues = (target: string, finalGate: string | undefined): readonly string[] => {
  const issues: string[] = [];
  if (!WORKING_DIRECTORY.test(target)) {
    issues.push(
      'TARGET DIRECTIVES must state **Working directory.** as a backticked absolute path.',
    );
  }
  if (finalGate === undefined) {
    issues.push('TARGET DIRECTIVES must state **Final gate.** as a backticked command.');
  }
  const cap = REPAIR_CAP.exec(target)?.[1];
  if (cap === undefined || !(toCount(cap) > 0)) {
    issues.push('TARGET DIRECTIVES must state a Repair-attempt cap of at least one attempt.');
  }
  return issues;
};

const blockIssues = (target: string, finalGate: string | undefined): readonly string[] => [
  ...evidenceIssues(target),
  ...shapedBlock(
    target,
    'Prototype record',
    PROTOTYPE_BULLET,
    '"Prototype P-n | cmd: | out: | conclusion:" or "Prototype none | reason:"',
  ),
  ...shapedBlock(
    target,
    'Impact map',
    IMPACT_BULLET,
    '"Consumer: | risk: | proof:" or "Consumer none | reason:"',
  ),
  ...lineIssues(target, finalGate),
];

const verificationIssues = (verification: string, known: ReadonlySet<string>): readonly string[] =>
  verification
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => ITEM_LINE.test(line))
    .flatMap((item) => {
      const ids = [...item.matchAll(VERIFICATION_ID)].map((match) => match[0]);
      return ids.length === 0
        ? [`Verification item names no R-n or S-n id: "${item.slice(0, 60)}"`]
        : ids
            .filter((id) => !known.has(id))
            .map((id) => `Verification item names ${id}, which the plan does not declare.`);
    });

const coverageIssues = (
  target: string,
  verification: string,
  steps: readonly PlanStep[],
): readonly string[] => {
  const rows = [...target.matchAll(REQUIREMENT_ROW)];
  const known = new Set([...rows.map((row) => row[1] ?? ''), ...steps.map((step) => step.id)]);
  return [...requirementIssues(rows, steps), ...verificationIssues(verification, known)];
};

export const consistencyIssues = (body: string, sections: PlanSections): readonly string[] => {
  const target = sections['TARGET DIRECTIVES'] ?? '';
  const workflow = sections['CHRONOLOGICAL WORKFLOW'] ?? '';
  const output = sections['RIGID OUTPUT SCHEMA'] ?? '';
  const verification = sections['SYSTEMATIC VERIFICATION CHECKLIST'] ?? '';
  const execution = [
    workflow,
    sections['TOOL STRATEGY & FALLBACKS'] ?? '',
    verification,
    output,
  ].join('\n');
  const blocks = phaseBlocks(workflow);
  const labels = outputLabels(output);
  const steps = parseWorkflowSteps(workflow).steps;
  const finalGate = FINAL_GATE.exec(target)?.[1];
  return [
    ...labelCountIssues(body, labels),
    ...exclusionIssues(target, steps),
    ...countIssues(body, labels, blocks.length),
    ...capIssues(body, execution),
    ...blockIssues(target, finalGate),
    ...coverageIssues(target, verification, steps),
    ...sanitizerIssues(steps, finalGate),
    ...registerIssues(body, target),
    ...phaseIssues(blocks),
  ];
};
