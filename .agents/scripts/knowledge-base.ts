/**
 * scripts/knowledge-base.ts - the caller-facing knowledge-base CLI surface and process entry.
 *
 * The implementation lives in the sibling modules under ./knowledge-base/; this entry keeps the
 * public surface byte-for-byte stable so every existing importer and test resolves the same verbs,
 * helpers, flag grammar, help text, and envelopes from `scripts/knowledge-base.js` exactly as before.
 */

import { runMain } from '../utils/cli/index.js';
import { command, createCommand } from './knowledge-base/cli.js';

export { parseOkfConcept, renderOkfConcept, validateOkfMetadata } from '../utils/okf.js';

export type { CapturedConcept } from './knowledge-base/capture.js';
export {
  admitAndCaptureConcept,
  captureConcept,
  judgeConceptAdmission,
  renderCapturedConcept,
} from './knowledge-base/capture.js';
export type { KnowledgeBaseDependencies } from './knowledge-base/cli.js';
export type { DirectoryIndexEntry } from './knowledge-base/concept.js';
export {
  conceptIndexPath,
  isKbConceptPath,
  renderDirectoryIndex,
  scopeIndexPath,
} from './knowledge-base/concept.js';
export type { PlanImportDocument, PlanImportReceipt } from './knowledge-base/import-plan.js';
export { importPlan, parsePlanForImport } from './knowledge-base/import-plan.js';
export type { Lesson } from './knowledge-base/lesson.js';
export { renderLessonBody, validateLesson } from './knowledge-base/lesson.js';
export type {
  ReconciliationDisposition,
  ReconciliationLink,
  ReconciliationOperation,
  ReconciliationPlan,
  ReconciliationReceipt,
} from './knowledge-base/reconcile.js';
export { reconcileConcepts } from './knowledge-base/reconcile.js';
export type {
  KbInfo,
  KnowledgeBaseBatchSearchResult,
  KnowledgeBaseSearchReceipt,
  KnowledgeSearchResult,
} from './knowledge-base/search.js';
export {
  buildKbInfo,
  listKbScopeIndexes,
  maxKnowledgeBaseBatchSize,
  searchKnowledgeBase,
  searchKnowledgeBaseBatch,
  searchKnowledgeBaseWithFallback,
} from './knowledge-base/search.js';
export type { KnowledgeBaseTelemetry } from './knowledge-base/telemetry.js';
export { readKnowledgeBaseConcept } from './knowledge-base/telemetry.js';
export { command, createCommand };

void runMain(command, import.meta.main);
