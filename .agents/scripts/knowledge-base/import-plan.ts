/**
 * knowledge-base/import-plan.ts - slice one completed six-section plan into a validated OKF concept
 * and import it, optionally folding in its sibling plan-delta record.
 */

import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import matter from 'gray-matter';
import type { FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';
import {
  DEVIATION_CLASSES,
  type DeltaRecord,
  deltaPathFor,
  parseDeltaRecord,
} from '../plans/aidx-delta.js';
import { admitAndCaptureConcept, type CapturedConcept, captureConcept } from './capture.js';
import { isKbConceptPath } from './concept.js';
import type { KnowledgeBaseTelemetry } from './telemetry.js';

export interface PlanImportDocument {
  readonly headings: readonly string[];
  readonly objective: string;
  readonly repoSearchIndex: string;
  readonly sections: Readonly<Record<string, string>>;
  readonly title: string;
}

export interface PlanImportReceipt {
  readonly concept: CapturedConcept;
  readonly conceptPath: string;
  readonly planPath: string;
  readonly repoSearchIndex: string;
  readonly sections: readonly string[];
}

const planFrontmatterFields = new Set([
  'title',
  'repo_search_index',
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

const planSection = (body: string, heading: string, nextHeading?: string): string => {
  // biome-ignore lint/security/noSecrets: -
  const end = nextHeading ? `(?=^## \\d+\\. ${nextHeading}\\n)` : '(?![\\s\\S])';
  const match = new RegExp(`^## \\d+\\. ${heading}\\n([\\s\\S]*?)${end}`, 'mu').exec(body);
  if (!match?.[1]?.trim()) {
    throw new Error(`Plan section is required: ${heading}.`);
  }
  return match[1].trim();
};

const planSlug = (title: string): string => {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 96);
  if (!slug) {
    throw new Error('Plan title must contain letters or numbers.');
  }
  return slug;
};

export const privateKnowledgeBaseRoot = (): string =>
  resolve(homedir(), 'Library', 'Application Support', 'agent-knowledge-base');

const renderDeltaSection = (delta: DeltaRecord): string => {
  const classes = DEVIATION_CLASSES.map((name) => ({
    count: delta.deviations.filter((deviation) => deviation.class === name).length,
    name,
  })).filter((entry) => entry.count > 0);
  return [
    '## Plan delta',
    '',
    `- Plan: ${delta.plan}`,
    `- Steps: ${delta.steps.planned} planned, ${delta.steps.completed} completed, ${delta.steps.skipped} skipped`,
    `- Unforeseen deviations: ${delta.unforeseen} (score ${delta.score})`,
    ...delta.caps.map((cap) => `- Cap ${cap.id}: ${cap.used} used of ${cap.planned}`),
    ...classes.map((entry) => `- Deviations ${entry.name}: ${entry.count}`),
  ].join('\n');
};

const importBody = (document: PlanImportDocument, delta?: DeltaRecord): string =>
  [
    ...document.headings.map((heading) => `## ${heading}\n\n${document.sections[heading]}`),
    ...(delta ? [renderDeltaSection(delta)] : []),
  ].join('\n\n');

const requiredPlanField = (data: Record<string, unknown>, field: string): string => {
  const value = data[field];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Plan frontmatter field is required: ${field}.`);
  }
  return value.trim();
};

export const parsePlanForImport = (content: string): PlanImportDocument => {
  if (!matter.test(content)) {
    throw new Error('Plan YAML frontmatter is required for KB import.');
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
      'KB plan import requires the six H2 numbered sections in template order: ## 1. TARGET DIRECTIVES through ## 6. RIGID OUTPUT SCHEMA.',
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
    repoSearchIndex: requiredPlanField(metadata, 'repo_search_index'),
    sections,
    title: requiredPlanField(metadata, 'title'),
  };
};

export const importPlan = async (
  fileSystem: FileSystem,
  kbRoot: string,
  planPath: string,
  telemetry?: KnowledgeBaseTelemetry,
): Promise<PlanImportReceipt> => {
  if (!kbRoot.startsWith('/') || !planPath.startsWith('/')) {
    throw new Error('KB plan import requires absolute KB and plan paths.');
  }
  if (!planPath.includes('/.agents/plans/')) {
    throw new Error('KB plan import requires a plan under .agents/plans/.');
  }
  const document = parsePlanForImport(await readText(fileSystem, planPath));
  const conceptPath = `${document.repoSearchIndex}/plans/${planSlug(document.title)}.md`;
  if (!isKbConceptPath(conceptPath)) {
    throw new Error(`KB plan import produced an invalid concept path: ${conceptPath}`);
  }
  const description = document.objective.split(/\r?\n/u)[0].trim().slice(0, 240);
  const deltaPath = deltaPathFor(planPath);
  const delta = (await fileSystem.exists(deltaPath))
    ? parseDeltaRecord(await readText(fileSystem, deltaPath))
    : undefined;
  const sourceLabel = planPath.startsWith('/') ? basename(planPath) : planPath;
  const concept = await admitAndCaptureConcept(
    fileSystem,
    kbRoot,
    conceptPath,
    {
      description,
      tags: ['implementation-plan', document.repoSearchIndex],
      title: document.title,
      type: 'plan',
    },
    importBody(document, delta),
    `Source plan: ${sourceLabel}. Verification: imported by the knowledge-base plan importer.`,
    captureConcept,
    telemetry,
  );
  return {
    concept,
    conceptPath,
    planPath,
    repoSearchIndex: document.repoSearchIndex,
    sections: planSectionHeadings,
  };
};
