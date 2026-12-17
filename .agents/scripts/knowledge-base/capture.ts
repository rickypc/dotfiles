/**
 * knowledge-base/capture.ts - admission judgment and capture of one OKF concept, refreshing the
 * subject, scope, and root navigation indexes.
 */

import type { FileSystem } from '../../utils/filesystem.js';
import { writeText } from '../../utils/filesystem.js';
import {
  judgeKnowledgeAdmission,
  type KnowledgeAdmissionReceipt,
} from '../../utils/knowledge-base/observability.js';
import type { OkfMetadata } from '../../utils/knowledge-base/okf.js';
import { renderOkfConcept, validateOkfMetadata } from '../../utils/knowledge-base/okf.js';
import {
  conceptIndexPath,
  isKbConceptPath,
  mergedDirectoryIndex,
  readOptionalText,
  scopeIndexPath,
} from './concept.js';
import type { KnowledgeBaseTelemetry } from './telemetry.js';

export interface CapturedConcept {
  readonly admission?: KnowledgeAdmissionReceipt;
  readonly conceptPath: string;
  readonly rootIndexPath: string;
  readonly scopeIndexPath: string;
  readonly subjectIndexPath: string;
}

export type CaptureDependency = typeof captureConcept;

export const renderCapturedConcept = (
  metadata: OkfMetadata,
  evidence: string,
  body: string,
): string => {
  if (!evidence.trim()) {
    throw new Error('KB capture evidence is required.');
  }
  return renderOkfConcept(metadata, `${body.trim()}\n\n## Evidence\n\n${evidence.trim()}`);
};

export const captureConcept = async (
  fileSystem: FileSystem,
  kbRoot: string,
  relativePath: string,
  metadata: OkfMetadata,
  body: string,
  evidence: string,
): Promise<CapturedConcept> => {
  if (!kbRoot.startsWith('/')) {
    throw new Error('KB root must be an absolute path.');
  }
  if (!isKbConceptPath(relativePath)) {
    throw new Error(`Invalid KB concept path: ${relativePath}`);
  }
  const root = kbRoot.replace(/\/$/u, '');
  const [scope, subject, concept] = relativePath.split('/');
  const conceptFilePath = `${root}/${relativePath}`;
  const subjectIndexFilePath = `${root}/${conceptIndexPath(relativePath)}`;
  const scopeIndexFilePath = `${root}/${scopeIndexPath(relativePath)}`;
  const rootIndexFilePath = `${root}/index.md`;
  const [existingSubjectIndex, existingScopeIndex, existingRootIndex] = await Promise.all([
    readOptionalText(fileSystem, subjectIndexFilePath),
    readOptionalText(fileSystem, scopeIndexFilePath),
    readOptionalText(fileSystem, rootIndexFilePath),
  ]);
  await Promise.all([
    writeText(fileSystem, conceptFilePath, renderCapturedConcept(metadata, evidence, body)),
    writeText(
      fileSystem,
      subjectIndexFilePath,
      mergedDirectoryIndex(existingSubjectIndex, subject, {
        description: metadata.description,
        path: concept,
        title: metadata.title,
      }),
    ),
    writeText(
      fileSystem,
      scopeIndexFilePath,
      mergedDirectoryIndex(existingScopeIndex, scope, `${subject}/index.md`),
    ),
    writeText(
      fileSystem,
      rootIndexFilePath,
      mergedDirectoryIndex(existingRootIndex, 'Knowledge Base', `${scope}/index.md`),
    ),
  ]);
  return {
    conceptPath: conceptFilePath,
    rootIndexPath: rootIndexFilePath,
    scopeIndexPath: scopeIndexFilePath,
    subjectIndexPath: subjectIndexFilePath,
  };
};

export const judgeConceptAdmission = async (
  _fileSystem: FileSystem,
  kbRoot: string,
  relativePath: string,
  metadata: OkfMetadata,
  body: string,
  evidence: string,
  telemetry?: KnowledgeBaseTelemetry,
): Promise<KnowledgeAdmissionReceipt> => {
  if (!kbRoot.startsWith('/')) {
    throw new Error('KB root must be an absolute path.');
  }
  if (!isKbConceptPath(relativePath)) {
    throw new Error(`Invalid KB concept path: ${relativePath}`);
  }
  let candidateContent: string;
  try {
    candidateContent = renderCapturedConcept(metadata, evidence, body);
  } catch {
    candidateContent = JSON.stringify({ body, evidence, metadata });
  }
  const judgment = judgeKnowledgeAdmission(
    {
      body: typeof body === 'string' ? body : '',
      evidence: typeof evidence === 'string' ? evidence : '',
      metadata:
        typeof metadata === 'object' && metadata !== null
          ? (metadata as Readonly<Record<string, unknown>>)
          : {},
      renderedContent: candidateContent,
    },
    (candidate) => validateOkfMetadata(candidate as OkfMetadata),
  );
  if (telemetry) {
    await telemetry.admission(kbRoot, {
      contentHash: judgment.contentHash,
      matrixFingerprint: judgment.matrixFingerprint,
      path: relativePath,
      results: judgment.results,
      verdict: judgment.verdict,
    });
  }
  return judgment;
};

export const defaultCaptureDependency: CaptureDependency = captureConcept;

export const admitAndCaptureConcept = async (
  fileSystem: FileSystem,
  kbRoot: string,
  relativePath: string,
  metadata: OkfMetadata,
  body: string,
  evidence: string,
  capture: CaptureDependency = defaultCaptureDependency,
  telemetry?: KnowledgeBaseTelemetry,
): Promise<CapturedConcept> => {
  const judgment = await judgeConceptAdmission(
    fileSystem,
    kbRoot,
    relativePath,
    metadata,
    body,
    evidence,
    telemetry,
  );
  if (!judgment.admitted) {
    throw new Error(`KB admission rejected: ${JSON.stringify(judgment.results)}.`);
  }
  const captured = await capture(fileSystem, kbRoot, relativePath, metadata, body, evidence);
  return { ...captured, admission: judgment };
};
