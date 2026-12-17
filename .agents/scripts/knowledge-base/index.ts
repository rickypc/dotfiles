/**
 * scripts/knowledge-base/index.ts - the caller-facing knowledge-base CLI surface and process entry.
 *
 * The implementation lives in the sibling modules under ./knowledge-base/; this entry keeps the
 * public surface byte-for-byte stable so every existing importer and test resolves the same verbs,
 * helpers, flag grammar, help text, and envelopes from `scripts/knowledge-base.js` exactly as before.
 */

import { runMain } from '../../utils/cli/index.js';
import { withPlainDefault } from '../../utils/cli/plain-default.js';
import { command, createCommand } from './cli.js';

export {
  parseOkfConcept,
  renderOkfConcept,
  validateOkfMetadata,
} from '../../utils/knowledge-base/okf.js';

export type { CapturedConcept } from './capture.js';
export {
  admitAndCaptureConcept,
  captureConcept,
  judgeConceptAdmission,
  renderCapturedConcept,
} from './capture.js';
export type { KnowledgeBaseDependencies } from './cli.js';
export type { DirectoryIndexEntry } from './concept.js';
export {
  conceptIndexPath,
  isKbConceptPath,
  renderDirectoryIndex,
  scopeIndexPath,
} from './concept.js';
export { distillPlan, parsePlan } from './distill-plan.js';
export type {
  ReconciliationDisposition,
  ReconciliationLink,
  ReconciliationOperation,
  ReconciliationPlan,
  ReconciliationReceipt,
} from './reconcile.js';
export { reconcileConcepts } from './reconcile.js';
export type {
  KbInfo,
  KnowledgeBaseBatchSearchResult,
  KnowledgeBaseSearchReceipt,
  KnowledgeSearchResult,
} from './search.js';
export {
  buildKbInfo,
  listKbScopeIndexes,
  maxKnowledgeBaseBatchSize,
  searchKnowledgeBase,
  searchKnowledgeBaseBatch,
  searchKnowledgeBaseWithFallback,
} from './search.js';
export type { KnowledgeBaseTelemetry } from './telemetry.js';
export { readKnowledgeBaseConcept } from './telemetry.js';
export { command, createCommand };

void runMain(command, import.meta.main, withPlainDefault(Bun.argv.slice(2)));
