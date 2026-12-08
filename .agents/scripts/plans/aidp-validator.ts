import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import matter from 'gray-matter';
import type { CommandDeclaration } from '../../utils/cli/declaration.js';
import { runMain } from '../../utils/cli/index.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { agentsRootOf, type PlanStep, parseWorkflowSteps } from '../../utils/plans/steps.js';
import { consistencyIssues, itemLines } from './aidp-consistency.js';

export interface AidpPlanValidationReceipt {
  readonly headings: readonly string[];
  readonly planPath?: string;
  readonly repoSearchIndex?: string;
  readonly status: 'valid';
  readonly title: string;
}

export interface PlanValidatorDependencies {
  readonly checkStat: typeof stat;
  readonly read: typeof readFile;
}

export interface ValidateOptions {
  readonly agentsRoot?: string;
  readonly resume?: boolean;
}

export type ValidatorOutput = AidpPlanValidationReceipt | string;

export const AIDP_PLAN_HEADINGS = [
  'TARGET DIRECTIVES',
  'VARIABLE DEFINITION MATRIX',
  'CHRONOLOGICAL WORKFLOW',
  'TOOL STRATEGY & FALLBACKS',
  'SYSTEMATIC VERIFICATION CHECKLIST',
  'RIGID OUTPUT SCHEMA',
] as const;

const REQUIRED_FRONTMATTER = [
  'title',
  'repo_search_index',
  'created_at',
  'updated_at',
  'status',
] as const;

const PLACEHOLDER =
  /(?:\[(?:the |a |brief |specific |high-level |core |guardrails |specific file)[^\]]*\]|\b(?:TBD|TODO|PLACEHOLDER|FIXME)\b|\{\{[^}\n]*\}\}|<(?:path|file|symbol|value|type|name|command|slug|absolute-[^>]+)>)/iu;

const ASSUMPTION_SMELL =
  /\b(?:assume|assumed|assuming|should probably|likely|presumably|default to|I will|we will|typical|usually|by convention)\b/iu;

const ASSUMPTION_REBUTTAL = /\b(?:decision|clarified|assumption|evidence):/iu;

export class AidpPlanValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`AIDP plan validation failed:\n- ${issues.join('\n- ')}`);
    this.name = 'AidpPlanValidationError';
    this.issues = issues;
  }
}

const flagUnflaggedAssumption = (
  heading: string,
  line: string,
  following: string,
  issues: string[],
): void => {
  const smellMatch = ASSUMPTION_SMELL.exec(line);
  if (!smellMatch) {
    return;
  }
  const window = `${line}\n${following}`;
  if (!ASSUMPTION_REBUTTAL.test(window)) {
    issues.push(
      `${heading} contains an unflagged assumption phrase ("${smellMatch[0]}"); every assumption needs a decision:, clarified:, assumption:, or evidence: marker on the same or the next line, or must be removed.`,
    );
  }
};

const nonEmptyString = (value: unknown, label: string, issues: string[]): string => {
  if (typeof value !== 'string' || !value.trim()) {
    issues.push(`${label} must be a non-empty string.`);
    return '';
  }
  return value.trim();
};

const requireSection = (
  sections: Readonly<Record<string, string>>,
  heading: string,
  issues: string[],
  allowSchemaPlaceholders = false,
): string => {
  const value = sections[heading] ?? '';
  if (!value) {
    issues.push(`${heading} must contain content.`);
  }
  if (!allowSchemaPlaceholders && PLACEHOLDER.test(value)) {
    issues.push(`${heading} contains an unresolved placeholder.`);
  }
  return value;
};

const requireTerms = (
  section: string,
  heading: string,
  alternatives: readonly (readonly string[])[],
  issues: string[],
): void => {
  for (const group of alternatives) {
    if (!group.some((term) => new RegExp(`\\b${term}\\b`, 'iu').test(section))) {
      issues.push(`${heading} must state ${group.join(' or ')}.`);
    }
  }
};

const scanForUnflaggedAssumptions = (
  sections: Readonly<Record<string, string>>,
  issues: string[],
): void => {
  for (const [heading, text] of Object.entries(sections)) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      flagUnflaggedAssumption(heading, lines[i], lines[i + 1] ?? '', issues);
    }
  }
};

const sectionText = (body: string, heading: string, index: number): string => {
  const next = AIDP_PLAN_HEADINGS[index + 1];
  const pattern = next
    ? new RegExp(
        `^## ${index + 1}\\. ${heading}\\n([\\s\\S]*?)(?=^## ${index + 2}\\. ${next}\\n)`,
        'mu',
      )
    : new RegExp(`^## ${index + 1}\\. ${heading}\\n([\\s\\S]*)$`, 'mu');
  return pattern.exec(body)?.[1]?.trim() ?? '';
};

const validateH1MatchesTitle = (body: string, title: string, issues: string[]): void => {
  const h1Matches = [...body.matchAll(/^# (.+)$/gmu)];
  if (h1Matches.length === 0) {
    issues.push(
      'Plan body must begin with exactly one H1 (# <title>) on the first line after the YAML frontmatter.',
    );
    return;
  }
  if (h1Matches.length > 1) {
    issues.push(`Plan body must contain exactly one H1; found ${h1Matches.length}.`);
    return;
  }
  const h1Text = h1Matches[0][1].trim();
  if (h1Text !== title.trim()) {
    issues.push(
      `Document H1 ("${h1Text}") must equal the frontmatter title ("${title.trim()}") verbatim.`,
    );
  }
};

const validatePhaseBlock = (
  block: string,
  number: { readonly expected: number; readonly found: number },
  resume: boolean,
  issues: string[],
): void => {
  if (number.found !== number.expected) {
    issues.push(
      `Phase numbering must ascend from 1; expected Phase ${number.expected}, found Phase ${number.found}.`,
    );
  }
  requireTerms(
    block,
    `CHRONOLOGICAL WORKFLOW phase ${number.found}`,
    [['inputs', 'input'], ['completion'], ['resume']],
    issues,
  );
  const stepMark = resume ? /^- \[[ x-]\] \S/u : /^- \[ \] \S/u;
  if (!block.split('\n').some((line) => stepMark.test(line.trim()))) {
    issues.push(
      `CHRONOLOGICAL WORKFLOW phase ${number.found} must contain at least one ${resume ? '' : 'unchecked '}\`- [ ]\` step.`,
    );
  }
};

const validatePlanPath = (planPath: string, expectedIndex: string, issues: string[]): void => {
  const canonical = resolve(planPath);
  const marker = '/.agents/plans/';
  const markerIndex = canonical.lastIndexOf(marker);
  if (markerIndex <= 0 || !canonical.endsWith('.md')) {
    issues.push(
      'Plan path must be an absolute Markdown file under .agents/plans/<repo-search-index>.',
    );
    return;
  }
  const route = canonical.slice(markerIndex + marker.length).split('/');
  if (route.length !== 2 || route[0] !== expectedIndex || !route[1]) {
    issues.push(
      'Plan path must use the matching .agents/plans/<repo-search-index>/<plan>.md route.',
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(expectedIndex)) {
    issues.push('repo_search_index must be one safe path segment.');
  }
  if (basename(canonical) !== route.at(-1) || dirname(canonical).endsWith('/.agents/plans')) {
    issues.push('Plan path must identify one named plan file inside its index directory.');
  }
};

const validateWorkflowPhases = (workflow: string, resume: boolean, issues: string[]): void => {
  const headers = [...workflow.matchAll(/^### Phase (\d+) - .+$/gmu)];
  if (headers.length === 0) {
    issues.push(
      'CHRONOLOGICAL WORKFLOW must decompose the work into `### Phase N - <name>` blocks that each declare phase inputs, completion criteria, and a resume point.',
    );
    return;
  }
  if (itemLines(workflow.slice(0, headers[0]?.index ?? 0)).length > 0) {
    issues.push(
      'CHRONOLOGICAL WORKFLOW task items must sit inside a `### Phase N` block, not before the first phase heading.',
    );
  }
  headers.forEach((header, index) => {
    const block = workflow.slice(
      (header.index ?? 0) + header[0].length,
      headers[index + 1]?.index ?? workflow.length,
    );
    validatePhaseBlock(block, { expected: index + 1, found: Number(header[1]) }, resume, issues);
  });
};

const CODE_TARGET = /\.(?:[cm]?[jt]sx?)\b/u;
const DECISION_CLAIM =
  /\b(?:user decided|the user|owner confirmed|human owner|user authorized|user approved|user's decision|decision)\b/iu;

const stepIssues = (step: PlanStep, resume: boolean): readonly string[] => {
  const issues: string[] = [];
  if (step.mark !== ' ' && !resume) {
    issues.push(
      `${step.id}: a pending plan may hold only [ ] steps; use --resume for a partly executed plan.`,
    );
  }
  if (step.mark === ' ' && step.kind === 'manual' && CODE_TARGET.test(step.fields.Target ?? '')) {
    issues.push(`${step.id}: a code-file Target needs a run, user-run, or skill Cmd, not manual.`);
  }
  const claim = Object.entries(step.fields)
    .filter(([name]) => name !== 'Decision')
    .map(([, value]) => value)
    .join(' ');
  if (
    DECISION_CLAIM.test(claim)
    && step.fields.Decision === undefined
    && !/\b(?:decision:|clarified:)/iu.test(claim)
  ) {
    issues.push(
      `${step.id}: asserts a user decision without a decision: or clarified: marker or a Decision field.`,
    );
  }
  return issues;
};

const validateWorkflowSteps = (
  workflow: string,
  options: ValidateOptions,
  issues: string[],
): void => {
  const parsed = parseWorkflowSteps(workflow, options.agentsRoot);
  issues.push(...parsed.issues);
  if (itemLines(workflow).some((item) => !/^- \[[ x-]\] \S/u.test(item))) {
    issues.push('CHRONOLOGICAL WORKFLOW may contain only `- [ ]` task items, one step per line.');
  }
  if (!workflow.split('\n').some((line) => /^\s*- \[/u.test(line))) {
    issues.push('CHRONOLOGICAL WORKFLOW must contain steps.');
  }
  issues.push(...parsed.steps.flatMap((step) => stepIssues(step, options.resume === true)));
};

const validateSections = (body: string, options: ValidateOptions, issues: string[]) => {
  const headings = [...body.matchAll(/^## (\d+)\. (.+)$/gmu)].map(
    (match) => `${match[1]}. ${match[2]}`,
  );
  const expectedHeadings = AIDP_PLAN_HEADINGS.map((heading, index) => `${index + 1}. ${heading}`);
  if (headings.join('\n') !== expectedHeadings.join('\n')) {
    issues.push(
      'Plan must contain exactly the six AIDP H2 headings in order: ## 1. TARGET DIRECTIVES through ## 6. RIGID OUTPUT SCHEMA.',
    );
  }
  const sections = Object.fromEntries(
    AIDP_PLAN_HEADINGS.map((heading, index) => [heading, sectionText(body, heading, index)]),
  );
  const target = requireSection(sections, AIDP_PLAN_HEADINGS[0], issues);
  const variables = requireSection(sections, AIDP_PLAN_HEADINGS[1], issues);
  const workflow = requireSection(sections, AIDP_PLAN_HEADINGS[2], issues);
  const tools = requireSection(sections, AIDP_PLAN_HEADINGS[3], issues);
  const verification = requireSection(sections, AIDP_PLAN_HEADINGS[4], issues);
  const output = requireSection(sections, AIDP_PLAN_HEADINGS[5], issues, true);

  requireTerms(
    target,
    AIDP_PLAN_HEADINGS[0],
    [['objective'], ['scope'], ['exclude', 'exclusion', 'exclusions'], ['owner']],
    issues,
  );
  requireTerms(
    target,
    AIDP_PLAN_HEADINGS[0],
    [
      ['Evidence record'],
      ['receipt', 'receipts'],
      ['verified'],
      ['Bounded execution rules'],
      ['attempt', 'attempts'],
      ['checkpoint', 'checkpoints'],
    ],
    issues,
  );
  if (itemLines(variables).length < 1) {
    issues.push('VARIABLE DEFINITION MATRIX must contain at least one item or table row.');
  }
  requireTerms(variables, AIDP_PLAN_HEADINGS[1], [['type'], ['required', 'optional']], issues);
  validateWorkflowPhases(workflow, options.resume === true, issues);
  validateWorkflowSteps(workflow, options, issues);
  requireTerms(
    tools,
    AIDP_PLAN_HEADINGS[3],
    [['primary'], ['owner'], ['input'], ['fallback']],
    issues,
  );
  if (itemLines(verification).length < 1) {
    issues.push('SYSTEMATIC VERIFICATION CHECKLIST must contain at least one check.');
  }
  requireTerms(
    verification,
    AIDP_PLAN_HEADINGS[4],
    [
      ['objective'],
      ['variable', 'input'],
      ['workflow', 'result'],
      ['exclude', 'scope'],
      ['failure', 'stop'],
    ],
    issues,
  );
  requireTerms(
    output,
    AIDP_PLAN_HEADINGS[5],
    [['label', 'labels'], ['order'], ['delimiter', 'format'], ['required'], ['omit', 'omission']],
    issues,
  );
  return { headings, sections };
};

const validDate = (value: string, label: string, issues: string[]): void => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    issues.push(`${label} must use YYYY-MM-DD.`);
    return;
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    issues.push(`${label} must be a real calendar date.`);
  }
};

const validateFrontmatter = (
  parsed: ReturnType<typeof matter>,
  planPath: string | undefined,
  issues: string[],
) => {
  const metadata = parsed.data as Record<string, unknown>;
  const keys = Object.keys(metadata);
  if (
    keys.length !== REQUIRED_FRONTMATTER.length
    || REQUIRED_FRONTMATTER.some((field) => !keys.includes(field))
  ) {
    issues.push(`Frontmatter must contain exactly: ${REQUIRED_FRONTMATTER.join(', ')}.`);
  }
  const title = nonEmptyString(metadata.title, 'title', issues);
  const repoSearchIndex = nonEmptyString(metadata.repo_search_index, 'repo_search_index', issues);
  const createdAt = nonEmptyString(metadata.created_at, 'created_at', issues);
  const updatedAt = nonEmptyString(metadata.updated_at, 'updated_at', issues);
  const status = nonEmptyString(metadata.status, 'status', issues);
  if (createdAt) {
    validDate(createdAt, 'created_at', issues);
  }
  if (updatedAt) {
    validDate(updatedAt, 'updated_at', issues);
  }
  if (status && !/^(?:draft|pending|blocked|in-progress|completed?)$/iu.test(status)) {
    issues.push('status must be draft, pending, blocked, in-progress, complete, or completed.');
  }
  if (title && PLACEHOLDER.test(title)) {
    issues.push('title contains an unresolved placeholder.');
  }
  if (planPath) {
    validatePlanPath(planPath, repoSearchIndex, issues);
  }
  return { repoSearchIndex, title };
};

export const validateAidpPlan = (
  content: string,
  planPath?: string,
  options: { readonly resume?: boolean } = {},
): AidpPlanValidationReceipt => {
  const issues: string[] = [];
  let parsed: ReturnType<typeof matter>;
  try {
    parsed = matter(content);
  } catch {
    throw new AidpPlanValidationError(['Plan frontmatter must be valid YAML.']);
  }

  const { repoSearchIndex, title } = validateFrontmatter(parsed, planPath, issues);
  const { headings, sections } = validateSections(
    parsed.content.trim(),
    { agentsRoot: agentsRootOf(planPath ? resolve(planPath) : ''), resume: options.resume },
    issues,
  );
  validateH1MatchesTitle(parsed.content.trim(), title, issues);
  scanForUnflaggedAssumptions(sections, issues);
  issues.push(...consistencyIssues(parsed.content.trim(), sections));

  if (issues.length > 0) {
    throw new AidpPlanValidationError(issues);
  }
  return {
    headings,
    planPath: planPath ? resolve(planPath) : undefined,
    repoSearchIndex,
    status: 'valid',
    title,
  };
};

export const AIDP_PLAN_TEMPLATE: readonly string[] = [
  '---',
  'title: "{{title}}"',
  'repo_search_index: "{{index}}"',
  'created_at: "{{date}}"',
  'updated_at: "{{date}}"',
  'status: "pending"',
  '---',
  '# {{title}}',
  '',
  '<!-- Step grammar, one line per step: - [ ] S<n> | Target | Do | Why | Keep | Cmd | Expect | Stop-if | Maps | Dep, optionally followed by | Resp | Decision. Cmd starts with run, user-run, skill, or manual. A run Cmd is bun scripts/<name>.ts <args>, bun run test, bun test <paths>, or a read-only git command, with no shell characters. Expect is exit N with optional ; out has "text" or ; out lacks "text" clauses for run, and observed: <text> for the other kinds. Maps lists R-n ids or none. Dep lists earlier S ids or none. Delete this comment. -->',
  '',
  '## 1. TARGET DIRECTIVES',
  '',
  '**Objective.** {{objective}}',
  '',
  '**Included scope.** {{scope}}',
  '',
  '**Exclusions.**',
  '',
  '- Exclusion E-1 | covers: {{excluded-paths}} | {{reason}}',
  '',
  '**Requirements**',
  '',
  '- Requirement R-1 | actor/trigger: {{actor}} | result: {{result}} | must-not: {{must-not}} | proof: {{proof}} |',
  '',
  '**Predicted deviations**',
  '',
  '| ID | Trigger | Response | Budget |',
  '| ---- | ---- | ---- | ---- |',
  '| PD-1 | {{trigger}} | {{response}} | {{budget}} |',
  '',
  '**Agent Role / Human Owner / Authority & Escalation**',
  '',
  '- **Human Owner (Final Decision-Maker).** {{owner}}',
  '',
  '**Final gate.** `bun run test`',
  '',
  '**Working directory.** `/{{working-directory}}`',
  '',
  '**Prototype record**',
  '',
  '- Prototype P-1 | cmd: {{prototype-command}} | out: {{observed-output}} | conclusion: {{conclusion}}',
  '',
  '**Impact map**',
  '',
  '- Consumer: {{consumer}} | risk: {{risk}} | proof: {{proof-step}}',
  '',
  '**Evidence record**',
  '',
  '- **Receipt:** `/repo-search` {{repo-search-result}} (receipt: {{repo-search-receipt}}).',
  '- **Receipt:** `/knowledge-base` {{knowledge-base-result}} (receipt: {{knowledge-base-receipt}}).',
  '- **Verified:** {{fact}} (cmd: {{command}}; out: {{output}}).',
  '',
  '**Bounded execution rules**',
  '',
  '- Repair-attempt cap per step: three, then escalate to the human owner; checkpoints stay outside the plan body; change the plan only by checkbox state.',
  '',
  '## 2. VARIABLE DEFINITION MATRIX',
  '',
  '- `{{variable}}`: type {{type}}, required, value {{value}}.',
  '',
  '## 3. CHRONOLOGICAL WORKFLOW',
  '',
  '### Phase 1 - Preflight',
  '',
  'Phase inputs: {{inputs}}. Completion criteria: {{criteria}}. Resume point: {{resume-point}}. Deliverable: {{deliverable}}.',
  '',
  '- [ ] S1 | {{target-one}} | {{action}} | {{reason}} | {{preserved}} | run git status | exit 0 | {{stop-condition}} | R-1 | none',
  '',
  '### Phase 2 - Apply and verify',
  '',
  'Phase inputs: {{inputs}}. Completion criteria: {{criteria}}. Resume point: {{resume-point}}. Deliverable: {{deliverable}}.',
  '',
  '- [ ] S2 | {{target-two}} | {{action}} | {{reason}} | {{preserved}} | skill /bun-test-generator {{sut}} all | observed: {{observation}} | {{stop-condition}} | R-1 | S1',
  '- [ ] S3 | the whole working tree | preview hidden characters | the write pass applies once | no file changes | run bun scripts/sanitize-hidden.ts . | exit 0 | the preview names an unrelated path | none | S2',
  '- [ ] S4 | the whole working tree | apply the reviewed sanitizer pass | only reviewed paths change | protected files | run bun scripts/sanitize-hidden.ts . --write | exit 0 | a path outside the preview changes | none | S3',
  '- [ ] S5 | the final gate | run the configured final gate once | a green gate closes the work | all unrelated state | run bun run test | exit 0 | a nonzero exit | R-1 | S4',
  '',
  '## 4. TOOL STRATEGY & FALLBACKS',
  '',
  '- Primary method: {{method}}; owner {{tool-owner}}; input {{tool-input}}. Fallback: {{fallback}}.',
  '',
  '## 5. SYSTEMATIC VERIFICATION CHECKLIST',
  '',
  '- Objective: R-1 holds when S2 passes ({{objective-proof}}).',
  '- Variable and input checks: {{input-check}} (S1).',
  '- Workflow and result checks: {{result-check}} (S2, S3).',
  '- Scope and exclusion checks: exclusion E-1 holds (S4).',
  '- Failure and stop checks: {{stop-check}} (S5).',
  '',
  '## 6. RIGID OUTPUT SCHEMA',
  '',
  '1. `Result:` {{result-values}}',
  '2. `Limitations:` {{limitations}}',
  '',
  'Delimiter and format: a label, one space, then its value. Required labels appear once in order; omit nothing and write none for an empty value.',
];

export const createCommand = (
  overrides: Partial<PlanValidatorDependencies> = {},
): CommandDeclaration<ValidatorOutput> => {
  const { checkStat, read } = { checkStat: stat, read: readFile, ...overrides };
  return {
    commands: {
      template: {
        arity: [0, 0],
        renderText: (data) => (typeof data === 'string' ? data : JSON.stringify(data)),
        run: () => `${AIDP_PLAN_TEMPLATE.join('\n')}\n`,
        summary:
          'Print the six-section plan skeleton with the step grammar and every required block.',
      },
      validate: {
        arity: [1, 1],
        options: {
          resume: {
            description: 'Accept [x] and [-] steps so a partly executed plan validates.',
            type: 'boolean',
          },
        },
        positionals: '<absolute-plan-path>',
        run: async (input) => {
          const requested = input.positionals[0] ?? '';
          if (!requested.startsWith('/')) {
            throw new UsageError('The plan path must be absolute.');
          }
          const planPath = resolve(requested);
          const metadata = await checkStat(planPath);
          if (!metadata.isFile()) {
            throw new Error(`Plan path is not a regular file: ${planPath}`);
          }
          return validateAidpPlan(await read(planPath, 'utf8'), planPath, {
            resume: input.values.resume === true,
          });
        },
        summary: 'Validate one six-section AIDP plan and print its validation receipt.',
      },
    },
    defaultCommand: 'validate',
    script: 'scripts/plans/aidp-validator.ts',
    summary: 'Validate an AIDP plan, or print the plan template.',
  };
};

export const command = createCommand();

void runMain(command, import.meta.main);
