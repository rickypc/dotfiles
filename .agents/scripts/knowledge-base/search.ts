/**
 * knowledge-base/search.ts - token-based KB concept search, the local-only discovery with
 * repository-search fallback, and the bounded batch-search lane.
 */

import type { DirectoryEntry, FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';
import type { OkfMetadata } from '../../utils/okf.js';
import { parseOkfConcept } from '../../utils/okf.js';
import type { CommandExecutor } from '../../utils/process.js';
import { type RepoSearchEnvelope, repoSearchDiscover } from '../../utils/repo-search/index.js';
import { type BatchTask, runBatched } from '../evals/engine/batch.js';
import { sha256Hex } from '../evals/engine/seal.js';
import { optionalDirectory } from './concept.js';

export interface KbInfo {
  readonly availableIndexes: readonly string[];
  readonly resolvedRoot: string;
}

export interface KnowledgeBaseBatchSearchResult {
  readonly query: string;
  readonly receipt: KnowledgeBaseSearchReceipt;
}

export interface KnowledgeBaseSearchReceipt {
  readonly concepts: readonly KnowledgeSearchResult[];
  readonly discovery: RepoSearchEnvelope;
  readonly kbInfo: KbInfo;
}

export interface KnowledgeSearchResult {
  readonly description: string;
  readonly path: string;
  readonly title: string;
  readonly type: string;
}

export const maxKnowledgeBaseBatchSize = 4;

export const searchContentHashes = new WeakMap<KnowledgeSearchResult, string>();

type RankedKnowledgeSearchResult = KnowledgeSearchResult & {
  readonly contentHash: string;
  readonly weight: number;
};

export const listKbScopeIndexes = async (
  fileSystem: FileSystem,
  kbRoot: string,
): Promise<readonly string[]> => {
  const normalizedRoot = kbRoot.replace(/\/$/u, '');
  const entries = await optionalDirectory(fileSystem, normalizedRoot);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name !== 'shared')
    .sort((left, right) => left.localeCompare(right));
};

export const buildKbInfo = async (fileSystem: FileSystem, kbRoot: string): Promise<KbInfo> => ({
  availableIndexes: await listKbScopeIndexes(fileSystem, kbRoot),
  resolvedRoot: kbRoot.replace(/\/$/u, ''),
});

const tokenMatches = (haystack: string, token: string): boolean => {
  if (haystack.includes(token)) {
    return true;
  }
  return token.endsWith('s') && token.length > 3 && haystack.includes(token.slice(0, -1));
};

export const searchKnowledgeBase = async (
  fileSystem: FileSystem,
  kbRoot: string,
  query: string,
): Promise<readonly KnowledgeSearchResult[]> => {
  if (!kbRoot.startsWith('/')) {
    throw new Error('KB root must be an absolute path.');
  }
  const tokens = [...new Set(query.trim().toLocaleLowerCase('en-US').split(/\s+/u))].filter(
    (token) => token.length > 0,
  );
  if (tokens.length === 0) {
    throw new Error('KB search query is required.');
  }
  const normalizedRoot = kbRoot.replace(/\/$/u, '');
  const results: RankedKnowledgeSearchResult[] = [];
  const resultForEntry = async (
    directory: string,
    entry: DirectoryEntry,
  ): Promise<RankedKnowledgeSearchResult | undefined> => {
    if (entry.name === 'index.md' || !entry.name.endsWith('.md')) {
      return undefined;
    }
    const path = `${directory}/${entry.name}`;
    const content = await readText(fileSystem, path);
    let metadata: OkfMetadata;
    try {
      metadata = parseOkfConcept(content);
    } catch {
      return undefined;
    }
    const searchable = `${path}\n${metadata.title}\n${metadata.description}\n${content}`;
    const haystack = searchable.toLowerCase();
    if (!tokens.every((token) => tokenMatches(haystack, token))) {
      return undefined;
    }
    const headline = `${metadata.title}\n${metadata.description}`.toLowerCase();
    const weight = tokens.filter((token) => tokenMatches(headline, token)).length;
    return {
      contentHash: sha256Hex(content),
      description: metadata.description,
      path: path.slice(normalizedRoot.length + 1),
      title: metadata.title,
      type: metadata.type,
      weight,
    };
  };
  const walk = async (directory: string): Promise<void> => {
    const entries = await optionalDirectory(fileSystem, directory);
    for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      const result = await resultForEntry(directory, entry);
      if (result) {
        results.push(result);
      }
    }
  };
  await walk(normalizedRoot);
  return results
    .sort((left, right) => right.weight - left.weight || left.path.localeCompare(right.path))
    .map(({ weight: _weight, contentHash, ...result }) => {
      searchContentHashes.set(result, contentHash);
      return result;
    });
};

export const searchKnowledgeBaseWithFallback = async (
  fileSystem: FileSystem,
  executor: CommandExecutor,
  kbRoot: string,
  query: string,
): Promise<KnowledgeBaseSearchReceipt> => {
  const conceptsPromise = searchKnowledgeBase(fileSystem, kbRoot, query);
  const kbInfoPromise = buildKbInfo(fileSystem, kbRoot);
  const [concepts, discovery, kbInfo] = await Promise.all([
    conceptsPromise,
    repoSearchDiscover({
      allowedRoots: [kbRoot],
      discoveryMode: 'private-kb-local',
      executor,
      query,
      root: kbRoot,
      transport: null,
    }),
    kbInfoPromise,
  ]);
  return {
    concepts,
    discovery,
    kbInfo,
  };
};

export const searchKnowledgeBaseBatch = async (
  fileSystem: FileSystem,
  executor: CommandExecutor,
  kbRoot: string,
  queries: readonly string[],
): Promise<readonly KnowledgeBaseBatchSearchResult[]> => {
  if (queries.length === 0 || queries.length > maxKnowledgeBaseBatchSize) {
    throw new Error(`KB search-batch requires 1-${maxKnowledgeBaseBatchSize} queries.`);
  }
  const normalized = queries.map((query) => query.trim().toLocaleLowerCase('en-US'));
  if (normalized.some((query) => !query)) {
    throw new Error('KB search-batch queries must be nonblank.');
  }
  if (new Set(normalized).size !== normalized.length) {
    throw new Error('KB search-batch queries must be unique after normalization.');
  }
  const tasks: BatchTask<KnowledgeBaseSearchReceipt>[] = queries.map((query, index) => ({
    id: `query-${index}`,
    mode: 'read-only',
    run: () => searchKnowledgeBaseWithFallback(fileSystem, executor, kbRoot, query),
  }));
  const receipts = await runBatched(tasks);
  const receiptById = new Map(receipts.map((result) => [result.id, result.value]));
  return queries.map((query, index) => ({
    query,
    receipt: receiptById.get(`query-${index}`) as KnowledgeBaseSearchReceipt,
  }));
};
