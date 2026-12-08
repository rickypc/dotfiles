import { createHash } from 'node:crypto';

export type CmdKind = (typeof CMD_KINDS)[number];

export interface ExpectClauses {
  readonly exit: number;
  readonly has: readonly string[];
  readonly lacks: readonly string[];
}

export interface PlanStep {
  readonly command: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly id: string;
  readonly kind: CmdKind;
  readonly line: number;
  readonly mark: StepMark;
  readonly number: number;
  readonly phase: string;
  readonly skipped?: string;
}

export type StepField = (typeof STEP_FIELDS)[number];

export type StepMark = ' ' | '-' | 'x';

export interface StepParse {
  readonly issues: readonly string[];
  readonly step?: PlanStep;
}

export interface WorkflowParse {
  readonly issues: readonly string[];
  readonly steps: readonly PlanStep[];
}

export const CMD_KINDS = ['run', 'user-run', 'skill', 'manual'] as const;

export const OPTIONAL_FIELDS = ['Resp', 'Decision'] as const;

export const STEP_FIELDS = [
  'Target',
  'Do',
  'Why',
  'Keep',
  'Cmd',
  'Expect',
  'Stop-if',
  'Maps',
  'Dep',
] as const;

const BUN_RUN_ONLY = 'bun run allows only the test script.';
const CLAUSE = /; out (has|lacks) "([^"]+)"/gu;
const EXPECT_RUN = /^exit (\d{1,3})((?:; out (?:has|lacks) "[^"]+")*)$/u;
const FRONTMATTER = /^---\n[\s\S]*?\n---\n/u;
const GIT_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'diff',
  'log',
  'ls-files',
  'rev-parse',
  'show',
  'status',
]);
const GIT_UNSAFE = /^(?:--output|--ext-diff|--textconv|--open-files-in-pager|--exec-path|-c$|-C$)/u;
const MAP_ENTRY = /^R-\d+$/u;
const SHELL_META = /[;&|<>$`'\\(){}*?!~#\n\r]/u;
const SKIPPED_SUFFIX = /^(- \[[ x-]\] .*?) \| Skipped:.*$/gmu;
const STEP_ID = /^S([1-9]\d*)$/u;
const STEP_LINE = /^- \[(.)\] (.+)$/u;
const STEP_MARK = /^- \[[ x-]\]/gmu;
const TASK_ITEM = /^\s*- \[/u;

export const agentsRootOf = (planPath: string): string => {
  const index = planPath.lastIndexOf('/.agents/plans/');
  return index > 0 ? planPath.slice(0, index + '/.agents'.length) : '';
};

export const flipCheckbox = (
  plan: string,
  stepId: string,
  mark: 'x' | '-',
  reason = '',
): string => {
  if (mark === '-' && !reason.trim()) {
    throw new Error('A skipped step needs a reason.');
  }
  const lines = plan.split('\n');
  const index = lines.findIndex(
    (line) => /^- \[[ x-]\] /u.test(line) && line.slice(6).startsWith(`${stepId} | `),
  );
  if (index < 0) {
    throw new Error(`Step ${stepId} was not found in the plan.`);
  }
  const base = (lines[index] ?? '').slice(6).replace(/ \| Skipped:.*$/u, '');
  lines[index] = `- [${mark}] ${base}${mark === '-' ? ` | Skipped: ${reason.trim()}` : ''}`;
  return lines.join('\n');
};

const gitIssues = (subcommand: string | undefined, rest: readonly string[]): readonly string[] => {
  if (subcommand === undefined || !GIT_SUBCOMMANDS.has(subcommand)) {
    return [`git allows only: ${[...GIT_SUBCOMMANDS].join(', ')}.`];
  }
  return rest.some((token) => GIT_UNSAFE.test(token))
    ? ['git option is not allowed in a read-only command.']
    : [];
};

const isKind = (value: string | undefined): value is CmdKind =>
  CMD_KINDS.some((kind) => kind === value);

const isMark = (value: string): value is StepMark =>
  value === ' ' || value === 'x' || value === '-';

const isScriptPath = (path: string, agentsRoot: string): boolean =>
  !path.includes('..')
  && path.endsWith('.ts')
  && (path.startsWith('scripts/')
    || (agentsRoot !== '' && path.startsWith(`${agentsRoot}/scripts/`)));

const bunIssues = (
  first: string | undefined,
  rest: readonly string[],
  agentsRoot: string,
): readonly string[] => {
  if (first === 'run') {
    return rest.length === 1 && rest[0] === 'test' ? [] : [BUN_RUN_ONLY];
  }
  if (first === 'test') {
    return rest.every((token) => !token.startsWith('-') && !token.includes('..'))
      ? []
      : ['bun test accepts only paths without options or parent segments.'];
  }
  return first !== undefined && isScriptPath(first, agentsRoot)
    ? []
    : ['bun runs only a .ts script under scripts/ of the agents root, `run test`, or `test`.'];
};

const listOf = (value: string | undefined): readonly string[] =>
  (value ?? '').split(',').map((entry) => entry.trim());

export const normalizedBodyHash = (plan: string): string =>
  createHash('sha256')
    .update(plan.replace(FRONTMATTER, '').replace(SKIPPED_SUFFIX, '$1').replace(STEP_MARK, '- [ ]'))
    .digest('hex');

export const parseRunExpect = (text: string): ExpectClauses | undefined => {
  const match = EXPECT_RUN.exec(text);
  if (!match) {
    return undefined;
  }
  const clauses = [...(match[2] ?? '').matchAll(CLAUSE)];
  const texts = (kind: string): readonly string[] =>
    clauses.filter((clause) => clause[1] === kind).map((clause) => clause[2] ?? '');
  return { exit: Number(match[1]), has: texts('has'), lacks: texts('lacks') };
};

export const expectIssues = (kind: CmdKind, text: string): readonly string[] => {
  if (kind === 'run') {
    return parseRunExpect(text) === undefined
      ? [
          'Expect of a run step must be `exit N` optionally followed by `; out has "text"` or `; out lacks "text"` clauses.',
        ]
      : [];
  }
  return /^observed:\s*\S/u.test(text)
    ? []
    : ['Expect of a non-run step must start with `observed:` and name the observation.'];
};

const fieldIssues = (
  label: string,
  fields: Readonly<Record<string, string>>,
): readonly string[] => {
  const names: readonly string[] = [...STEP_FIELDS, ...OPTIONAL_FIELDS];
  const issues = names
    .filter((name) => fields[name] !== undefined && !fields[name])
    .map((name) => `${label}: field ${name} is empty.`);
  const [kind, ...words] = (fields.Cmd ?? '').split(' ');
  if (!isKind(kind)) {
    issues.push(`${label}: Cmd must start with one of ${CMD_KINDS.join(', ')}.`);
    return issues;
  }
  if (words.join(' ').trim() === '') {
    issues.push(`${label}: Cmd names no command or evidence after ${kind}.`);
  }
  issues.push(...expectIssues(kind, fields.Expect ?? '').map((issue) => `${label}: ${issue}`));
  return issues;
};

const referenceIssues = (step: PlanStep, seen: ReadonlySet<string>): readonly string[] => [
  ...listOf(step.fields.Dep)
    .filter((dep) => dep !== 'none' && !seen.has(dep))
    .map((dep) => `${step.id}: Dep ${dep} does not name an earlier step.`),
  ...listOf(step.fields.Maps)
    .filter((entry) => entry !== 'none' && !MAP_ENTRY.test(entry))
    .map((entry) => `${step.id}: Maps entry ${entry} is not an R-n id or none.`),
];

const splitSkipped = (
  parts: readonly string[],
): { readonly body: readonly string[]; readonly skipped?: string } => {
  const last = parts.at(-1) ?? '';
  return last.startsWith('Skipped:')
    ? { body: parts.slice(0, -1), skipped: last.slice('Skipped:'.length).trim() }
    : { body: parts };
};

const structureIssues = (
  label: string,
  mark: string,
  body: readonly string[],
  skipped: string | undefined,
): readonly string[] => {
  const issues: string[] = [];
  if (!isMark(mark)) {
    issues.push(`${label}: unknown checkbox mark [${mark}]; use [ ], [x], or [-].`);
  }
  if (!STEP_ID.test(body[0] ?? '')) {
    issues.push(`${label}: the first field must be an id such as S1.`);
  }
  const count = body.length - 1;
  const minimum = STEP_FIELDS.length;
  if (count < minimum || count > minimum + OPTIONAL_FIELDS.length) {
    issues.push(
      `${label}: expected ${minimum} to ${minimum + OPTIONAL_FIELDS.length} fields after the id but found ${count}.`,
    );
  }
  if (mark === '-' && !skipped) {
    issues.push(`${label}: a [-] step must end with \` | Skipped: <reason>\`.`);
  }
  if (mark !== '-' && skipped !== undefined) {
    issues.push(`${label}: only a [-] step may carry a Skipped suffix.`);
  }
  return issues;
};

export const parseStepLine = (line: string, phase = '', lineNumber = 0): StepParse => {
  const match = STEP_LINE.exec(line);
  if (!match) {
    return {
      issues: [`line ${lineNumber}: a workflow item must start with "- [ ] " at column 0.`],
    };
  }
  const mark = match[1] ?? '';
  const { body, skipped } = splitSkipped((match[2] ?? '').split(' | '));
  const id = body[0] ?? '';
  const label = STEP_ID.test(id) ? id : `line ${lineNumber}`;
  const issues = [...structureIssues(label, mark, body, skipped)];
  const names: readonly string[] = [...STEP_FIELDS, ...OPTIONAL_FIELDS];
  const fields = Object.fromEntries(
    body.slice(1).map((value, index) => [names[index] ?? '', value]),
  );
  if (issues.length > 0) {
    return { issues };
  }
  issues.push(...fieldIssues(label, fields));
  const [kind, ...words] = (fields.Cmd ?? '').split(' ');
  if (issues.length > 0 || !isKind(kind) || !isMark(mark)) {
    return { issues };
  }
  const step: PlanStep = {
    command: words.join(' ').trim(),
    fields,
    id,
    kind,
    line: lineNumber,
    mark,
    number: Number(id.slice(1)),
    phase,
    ...(skipped === undefined ? {} : { skipped }),
  };
  return { issues, step };
};

export const tokenize = (text: string): readonly string[] | undefined => {
  if (SHELL_META.test(text)) {
    return undefined;
  }
  const tokens = [...text.matchAll(/"([^"]*)"|(\S+)/gu)].map(
    ([, quoted, bare]) => quoted ?? bare ?? '',
  );
  return tokens.some((token) => token.includes('"')) ? undefined : tokens;
};

export const commandIssues = (text: string, agentsRoot = ''): readonly string[] => {
  const tokens = tokenize(text);
  if (tokens === undefined) {
    return ['command contains a shell metacharacter or an unbalanced quote.'];
  }
  const [executable, first, ...rest] = tokens;
  if (executable === 'git') {
    return gitIssues(first, rest);
  }
  if (executable === 'bun') {
    return bunIssues(first, rest, agentsRoot);
  }
  return [`command executable "${executable ?? ''}" is not allowlisted; use bun or git.`];
};

const crossIssues = (steps: readonly PlanStep[], agentsRoot: string): readonly string[] => {
  const issues: string[] = [];
  const seen = new Set<string>();
  let previous = 0;
  for (const step of steps) {
    if (step.number <= previous) {
      issues.push(`${step.id}: id duplicates or does not ascend after S${previous}.`);
    }
    previous = Math.max(previous, step.number);
    issues.push(...referenceIssues(step, seen));
    if (step.kind === 'run') {
      issues.push(
        ...commandIssues(step.command, agentsRoot).map((issue) => `${step.id}: ${issue}`),
      );
    }
    seen.add(step.id);
  }
  return issues;
};

export const parseWorkflowSteps = (workflow: string, agentsRoot = ''): WorkflowParse => {
  const steps: PlanStep[] = [];
  const issues: string[] = [];
  let phase = '';
  for (const [index, line] of workflow.split('\n').entries()) {
    if (line.startsWith('### ')) {
      phase = line.slice(4).trim();
    }
    if (TASK_ITEM.test(line)) {
      const parsed = parseStepLine(line, phase, index + 1);
      issues.push(...parsed.issues);
      if (parsed.step) {
        steps.push(parsed.step);
      }
    }
  }
  return { issues: [...issues, ...crossIssues(steps, agentsRoot)], steps };
};
