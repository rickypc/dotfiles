/**
 * knowledge-base/concept.ts - concept-path predicates, directory-index rendering, and the shared
 * read-only filesystem helpers the capture, search, and reconciliation modules all reuse.
 */

import type { DirectoryEntry, FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';

export interface DirectoryIndexEntry {
  readonly description?: string;
  readonly path: string;
  readonly title?: string;
}

const conceptPath =
  /^(?:shared|[A-Za-z0-9][A-Za-z0-9._-]*)\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/u;

const indexChildren = (content: string): readonly DirectoryIndexEntry[] =>
  [...content.matchAll(/^- \[([^\]]+)\]\(([^)]+)\)(?:\s+-\s(.*))?$/gmu)].map((match) => ({
    description: match[3]?.trim() || undefined,
    path: match[2],
    title: match[1],
  }));

export const isKbConceptPath = (path: string): boolean => conceptPath.test(path);

export const conceptIndexPath = (path: string): string => {
  if (!isKbConceptPath(path)) {
    throw new Error(`Invalid KB concept path: ${path}`);
  }
  const [scope, subject] = path.split('/');
  return `${scope}/${subject}/index.md`;
};

export const optionalDirectory = async (
  fileSystem: FileSystem,
  path: string,
): Promise<readonly DirectoryEntry[]> => {
  if (!fileSystem.readdir) {
    throw new Error('KB search requires directory listing support.');
  }
  try {
    return await fileSystem.readdir(path, { withFileTypes: true });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
};

export const readOptionalText = async (
  fileSystem: FileSystem,
  path: string,
): Promise<string | undefined> => {
  try {
    return await readText(fileSystem, path);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

const relativeLinkPath = (from: string, to: string): string => {
  const fromDirectory = from.split('/').slice(0, -1);
  const targetParts = to.split('/');
  let commonLength = 0;
  while (
    commonLength < fromDirectory.length
    && commonLength < targetParts.length - 1
    && fromDirectory[commonLength] === targetParts[commonLength]
  ) {
    commonLength += 1;
  }
  return [
    ...fromDirectory.slice(commonLength).map(() => '..'),
    ...targetParts.slice(commonLength),
  ].join('/');
};

export const linkTarget = (from: string, to: string): string => `](${relativeLinkPath(from, to)})`;

export const renderDirectoryIndex = (
  title: string,
  children: readonly (DirectoryIndexEntry | string)[],
): string => {
  if (!title.trim()) {
    throw new Error('KB index title is required.');
  }
  const entries = new Map<string, DirectoryIndexEntry>();
  for (const child of children) {
    const entry = typeof child === 'string' ? { path: child } : child;
    entries.set(entry.path, entry);
  }
  const links = [...entries.values()]
    .sort((left, right) => left.path.localeCompare(right.path))
    .map((entry) => {
      const label = entry.title ?? entry.path.replace(/\.md$/u, '');
      const description = entry.description ? ` - ${entry.description}` : '';
      return `- [${label}](${entry.path})${description}`;
    });
  return [`# ${title.trim()}`, '', ...links, ''].join('\n');
};

export const mergedDirectoryIndex = (
  existing: string | undefined,
  title: string,
  child: DirectoryIndexEntry | string,
): string => renderDirectoryIndex(title, [...(existing ? indexChildren(existing) : []), child]);

export const scopeIndexPath = (path: string): string => {
  if (!isKbConceptPath(path)) {
    throw new Error(`Invalid KB concept path: ${path}`);
  }
  return `${path.split('/')[0]}/index.md`;
};
