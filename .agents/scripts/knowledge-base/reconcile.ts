/**
 * knowledge-base/reconcile.ts - validate and apply a planned set of reconciliation operations,
 * creating the canonical owner and updating its related concepts in one atomic pass.
 */

import type { FileSystem } from '../../utils/filesystem.js';
import type { KnowledgeAdmissionReceipt } from '../../utils/knowledge-base/observability.js';
import type { OkfMetadata } from '../../utils/knowledge-base/okf.js';
import { validateOkfMetadata } from '../../utils/knowledge-base/okf.js';
import { type CapturedConcept, captureConcept, judgeConceptAdmission } from './capture.js';
import { isKbConceptPath, linkTarget, readOptionalText } from './concept.js';
import type { KnowledgeBaseTelemetry } from './telemetry.js';

export type ReconciliationDisposition = 'link-related' | 'new-primary' | 'update-existing';

export interface ReconciliationLink {
  readonly from: string;
  readonly to: string;
}

export interface ReconciliationOperation {
  readonly body: string;
  readonly disposition: ReconciliationDisposition;
  readonly evidence: string;
  readonly metadata: OkfMetadata;
  readonly relativePath: string;
}

export interface ReconciliationPlan {
  readonly canonicalPath: string;
  readonly links: readonly ReconciliationLink[];
  readonly operations: readonly ReconciliationOperation[];
}

export interface ReconciliationReceipt {
  readonly concepts: readonly CapturedConcept[];
  readonly links: readonly ReconciliationLink[];
}

const validateReconciliationHeader = (plan: ReconciliationPlan): void => {
  if (!isKbConceptPath(plan.canonicalPath)) {
    throw new Error(`Invalid KB concept path: ${plan.canonicalPath}`);
  }
  if (plan.operations.length === 0) {
    throw new Error('KB reconciliation requires at least one operation.');
  }
  if (
    plan.operations.filter((operation) => operation.relativePath === plan.canonicalPath).length
    !== 1
  ) {
    throw new Error('KB reconciliation requires exactly one canonical owner.');
  }
};

const validateReconciliationLinks = (
  plan: ReconciliationPlan,
  paths: ReadonlySet<string>,
): void => {
  for (const link of plan.links) {
    if (!paths.has(link.from) || !paths.has(link.to)) {
      throw new Error('KB reconciliation links must connect planned concepts.');
    }
    const source = plan.operations.find((operation) => operation.relativePath === link.from);
    if (!source?.body.includes(linkTarget(link.from, link.to))) {
      throw new Error(`KB reconciliation is missing declared link: ${link.from} -> ${link.to}`);
    }
  }
};

const validateReconciliationOperation = async (
  fileSystem: FileSystem,
  kbRoot: string,
  operation: ReconciliationOperation,
  paths: Set<string>,
): Promise<void> => {
  if (!isKbConceptPath(operation.relativePath) || paths.has(operation.relativePath)) {
    throw new Error(
      `KB reconciliation has an invalid or duplicate path: ${operation.relativePath}`,
    );
  }
  paths.add(operation.relativePath);
  validateOkfMetadata(operation.metadata);
  if (!operation.body.trim() || !operation.evidence.trim()) {
    throw new Error(`KB reconciliation requires body and evidence: ${operation.relativePath}`);
  }
  const existing = await readOptionalText(
    fileSystem,
    `${kbRoot.replace(/\/$/u, '')}/${operation.relativePath}`,
  );
  if (operation.disposition === 'new-primary' && existing) {
    throw new Error(`KB reconciliation new-primary already exists: ${operation.relativePath}`);
  }
  if (operation.disposition !== 'new-primary' && !existing) {
    throw new Error(`KB reconciliation requires an existing concept: ${operation.relativePath}`);
  }
};

const validateReconciliationPlan = async (
  fileSystem: FileSystem,
  kbRoot: string,
  plan: ReconciliationPlan,
): Promise<void> => {
  validateReconciliationHeader(plan);
  const paths = new Set<string>();
  for (const operation of plan.operations) {
    await validateReconciliationOperation(fileSystem, kbRoot, operation, paths);
  }
  validateReconciliationLinks(plan, paths);
};

export const reconcileConcepts = async (
  fileSystem: FileSystem,
  kbRoot: string,
  plan: ReconciliationPlan,
  telemetry?: KnowledgeBaseTelemetry,
): Promise<ReconciliationReceipt> => {
  if (!kbRoot.startsWith('/')) {
    throw new Error('KB root must be an absolute path.');
  }
  await validateReconciliationPlan(fileSystem, kbRoot, plan);
  const admissions: KnowledgeAdmissionReceipt[] = [];
  for (const operation of plan.operations) {
    admissions.push(
      await judgeConceptAdmission(
        fileSystem,
        kbRoot,
        operation.relativePath,
        operation.metadata,
        operation.body,
        operation.evidence,
        telemetry,
      ),
    );
  }
  const rejected = admissions.flatMap((judgment, index) =>
    judgment.admitted ? [] : [{ judgment, path: plan.operations[index]?.relativePath }],
  );
  if (rejected.length > 0) {
    throw new Error(`KB reconciliation admission rejected: ${JSON.stringify(rejected)}.`);
  }
  const concepts: CapturedConcept[] = [];
  for (const [index, operation] of plan.operations.entries()) {
    concepts.push({
      ...(await captureConcept(
        fileSystem,
        kbRoot,
        operation.relativePath,
        operation.metadata,
        operation.body,
        operation.evidence,
      )),
      admission: admissions[index],
    });
  }
  return { concepts, links: plan.links };
};
