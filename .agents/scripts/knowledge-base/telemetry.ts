/**
 * knowledge-base/telemetry.ts - the injectable telemetry boundary, the attributed concept read, and
 * the ordered access-hit receipts search and read commands record.
 */

import type { FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';
import type {
  judgeSessionUsefulness,
  recordAccessEvent,
  recordAdmissionJudgment,
  recordSearchAccess,
  reportSessionAccess,
  SearchAccessHit,
} from '../../utils/knowledge-base/observability.js';
import type { OkfMetadata } from '../../utils/knowledge-base/okf.js';
import { parseOkfConcept } from '../../utils/knowledge-base/okf.js';
import { sha256Hex } from '../evals/engine/seal.js';
import { isKbConceptPath } from './concept.js';
import {
  type KnowledgeBaseSearchReceipt,
  type KnowledgeSearchResult,
  searchContentHashes,
} from './search.js';

export interface KnowledgeBaseTelemetry {
  readonly admission: typeof recordAdmissionJudgment;
  readonly event: typeof recordAccessEvent;
  readonly report: typeof reportSessionAccess;
  readonly search: typeof recordSearchAccess;
  readonly usefulness: typeof judgeSessionUsefulness;
}

export const conceptAccessHits = (concepts: readonly KnowledgeSearchResult[]): SearchAccessHit[] =>
  concepts.map((concept) => {
    const contentHash = searchContentHashes.get(concept);
    return {
      ...(contentHash ? { contentHash } : {}),
      resourceId: concept.path,
      resourceType: 'knowledge' as const,
      title: concept.title,
    };
  });

export const orderedSearchHitsForReceipt = (
  receipt: KnowledgeBaseSearchReceipt,
): SearchAccessHit[] => [
  ...conceptAccessHits(receipt.concepts),
  ...receipt.discovery.results.flatMap((result) => {
    const resourceId = result.location ?? result.name;
    if (typeof resourceId !== 'string' || resourceId.trim().length === 0) {
      return [];
    }
    return [
      {
        resourceId,
        resourceType: 'other' as const,
        ...(typeof result.name === 'string' ? { title: result.name } : {}),
      },
    ];
  }),
];

export const readKnowledgeBaseConcept = async (
  fileSystem: FileSystem,
  kbRoot: string,
  relativePath: string,
  sessionId?: string,
  telemetry?: KnowledgeBaseTelemetry,
): Promise<{
  readonly content: string;
  readonly contentHash: string;
  readonly metadata: OkfMetadata;
  readonly path: string;
  readonly resourceType: 'knowledge';
  readonly sessionId?: string;
}> => {
  if (!kbRoot.startsWith('/') || !isKbConceptPath(relativePath)) {
    throw new Error('KB read requires an absolute root and a valid concept-relative path.');
  }
  const path = `${kbRoot.replace(/\/$/u, '')}/${relativePath}`;
  const content = await readText(fileSystem, path);
  const metadata = parseOkfConcept(content);
  const contentHash = sha256Hex(content);
  if (telemetry) {
    await telemetry.event(kbRoot, {
      contentHash,
      eventType: 'read',
      resourceId: relativePath,
      resourceType: 'knowledge',
      ...(sessionId ? { sessionId } : {}),
    });
  }
  return {
    content,
    contentHash,
    metadata,
    path: relativePath,
    resourceType: 'knowledge',
    ...(sessionId ? { sessionId } : {}),
  };
};
