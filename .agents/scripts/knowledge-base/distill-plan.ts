/**
 * knowledge-base/distill-plan.ts - read one completed six-section plan and its delta record and
 * print the material and the method for distilling it into durable lessons. It writes nothing: the
 * caller captures each lesson and then retires the plan.
 */
import matter from 'gray-matter';
import type { FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';
import { type DeltaRecord, deltaPathFor, parseDeltaRecord } from '../plans/aidx-delta.js';
export interface PlanDocument {
  readonly headings: readonly string[];
  readonly objective: string;
  readonly planIndex: string;
  readonly sections: Readonly<Record<string, string>>;
  readonly title: string;
}
const planFrontmatterFields = new Set([
  'title',
  'plan_index',
  'created_at',
  'updated_at',
  'status',
]);

const planSectionHeadings = [
  'TARGET DIRECTIVES',
  'VARIABLE DEFINITION MATRIX',
  'CHRONOLOGICAL WORKFLOW',
  'TOOL STRATEGY & FALLBACKS',
  'SYSTEMATIC VERIFICATION CHECKLIST',
  'RIGID OUTPUT SCHEMA',
] as const;

const decisionsIn = (workflow: string): readonly string[] =>
  workflow
    .split(/\r?\n/u)
    .map((line) => /decision:\s*(.+)$/u.exec(line)?.[1]?.trim() ?? '')
    .filter(Boolean);

const deltaLines = (delta: DeltaRecord | undefined): readonly string[] =>
  delta
    ? [
        ...delta.deviations.map((deviation) => `- ${deviation.class}: ${deviation.note}`),
        ...delta.caps
          .filter((cap) => cap.used > cap.planned)
          .map((cap) => `- cap ${cap.id}: ${cap.used} used of ${cap.planned}`),
      ]
    : [];

const planSection = (body: string, heading: string, nextHeading?: string): string => {
  // biome-ignore lint/security/noSecrets: -
  const end = nextHeading ? `(?=^## \\d+\\. ${nextHeading}\\n)` : '(?![\\s\\S])';
  const match = new RegExp(`^## \\d+\\. ${heading}\\n([\\s\\S]*?)${end}`, 'mu').exec(body);
  if (!match?.[1]?.trim()) {
    throw new Error(`Plan section is required: ${heading}.`);
  }
  return match[1].trim();
};

const requiredPlanField = (data: Record<string, unknown>, field: string): string => {
  const value = data[field];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Plan frontmatter field is required: ${field}.`);
  }
  return value.trim();
};

export const parsePlan = (content: string): PlanDocument => {
  if (!matter.test(content)) {
    throw new Error('Plan YAML frontmatter is required for distillation.');
  }
  const parsed = matter(content);
  const metadata = parsed.data as Record<string, unknown>;
  const unsupported = Object.keys(metadata).filter((field) => !planFrontmatterFields.has(field));
  if (unsupported.length > 0) {
    throw new Error(`Plan frontmatter has unsupported field(s): ${unsupported.join(', ')}.`);
  }
  const body = parsed.content.trim();
  const headings = [...body.matchAll(/^## \d+\. (.+)$/gmu)].map((match) => match[1].trim());
  if (headings.join('\n') !== planSectionHeadings.join('\n')) {
    throw new Error(
      'Plan distillation requires the six H2 numbered sections in template order: ## 1. TARGET DIRECTIVES through ## 6. RIGID OUTPUT SCHEMA.',
    );
  }
  const sections = Object.fromEntries(
    planSectionHeadings.map((heading, index) => [
      heading,
      planSection(body, heading, planSectionHeadings[index + 1]),
    ]),
  );
  return {
    headings: planSectionHeadings,
    objective: sections['TARGET DIRECTIVES'],
    planIndex: requiredPlanField(metadata, 'plan_index'),
    sections,
    title: requiredPlanField(metadata, 'title'),
  };
};

const section = (title: string, lines: readonly string[]): readonly string[] =>
  lines.length > 0
    ? [`${title}:`, ...lines.map((line) => (line.startsWith('- ') ? line : `- ${line}`))]
    : [];
const method = [
  'method:',
  '1. Keep only what a reader two weeks from now cannot read from the code: why it was decided or why it broke, when it applies, how to act (the exact command, contract or steps), and the evidence (date, command, result).',
  '2. One lesson per record, at most 40 lines, written with current names only. Never store the plan, its steps, its progress, or measurements that go stale.',
  '3. For each lesson run `search <kb-root> <terms>` first and choose update-existing, new-primary or link-related. Merge records that overlap.',
  '4. Write with `capture` (one record) or `reconcile` (several).',
  '5. After every receipt succeeds, retire the plan with `move <agents-root> <plan-path> "<records it was distilled into>"`; with no durable lesson, retire it with that reason.',
];
export const distillPlan = async (fileSystem: FileSystem, planPath: string): Promise<string> => {
  if (!planPath.startsWith('/')) {
    throw new Error('Plan distillation requires an absolute plan path.');
  }
  if (!planPath.includes('/.agents/plans/')) {
    throw new Error('Plan distillation requires a plan under .agents/plans/.');
  }
  const document = parsePlan(await readText(fileSystem, planPath));
  const deltaPath = deltaPathFor(planPath);
  const delta = (await fileSystem.exists(deltaPath))
    ? parseDeltaRecord(await readText(fileSystem, deltaPath))
    : undefined;
  return [
    `plan: ${document.title}`,
    `scope: ${document.planIndex}`,
    `objective: ${document.objective.split(/\r?\n/u)[0]?.trim() ?? ''}`,
    ...section('decisions', decisionsIn(document.sections['CHRONOLOGICAL WORKFLOW'] ?? '')),
    ...section('deviations', deltaLines(delta)),
    ...method,
  ].join('\n');
};
