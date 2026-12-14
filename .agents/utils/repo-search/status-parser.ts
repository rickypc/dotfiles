import { errorMessage } from '../cli/errors.js';
import type { SearchAttempt } from '../search-fallback.js';
import {
  backendCall,
  callAttempt,
  canonicalPath,
  containsPath,
  type RepoSearchProject,
} from './envelope.js';
import { tokenizeBackendRow } from './tokenizer.js';
import type { RepoSearchTransport } from './transport.js';

interface ParsedIndexStatus {
  readonly indexedAt: string | null;
  readonly ready: boolean;
  readonly rootPath: string | null;
}

export interface ParsedRow {
  readonly file: string;
  readonly label: string;
  readonly lines: string;
  readonly qn: string;
  /** The backend BM25 rank column; empty for code-search rows, which carry none. */
  readonly rank: string;
}

export interface ParsedSearchCode {
  readonly hasMore: boolean;
  readonly rows: readonly ParsedRow[];
}

export interface ParsedSearchGraph {
  readonly hasMore: boolean;
  readonly rows: readonly ParsedRow[];
}

/** Collects the unindented key-value lines of the backend `index_status` report. */
const indexStatusValues = (text: string): Map<string, string> => {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (!line.startsWith(' ') && !line.startsWith('\t')) {
      const match = /^([a-z_]+):\s*(.*)$/u.exec(line.trim());
      if (match) {
        const [, key = '', value = ''] = match;
        values.set(key, value);
      }
    }
  }
  return values;
};

const parsedRow = (tokens: readonly string[], ranked: boolean): ParsedRow | undefined =>
  tokens.length >= 4
    ? {
        file: tokens[2] ?? '',
        label: tokens[1] ?? '',
        lines: tokens[3] ?? '',
        qn: tokens[0] ?? '',
        rank: ranked ? (tokens[4] ?? '') : '',
      }
    : undefined;

/** Parses the backend `index_status` key-value report. */
export const parseIndexStatus = (text: string): ParsedIndexStatus => {
  const values = indexStatusValues(text);
  return {
    indexedAt: values.get('indexed_at') ?? null,
    ready: values.get('status') === 'ready',
    rootPath: values.get('root_path') ?? null,
  };
};

/**
 * Resolves only an explicit repo-search root mapping. A shared parent directory is not
 * evidence that a child repository belongs to a parent index.
 */
export const repoSearchProjectForRoot = (
  projectRoot: string,
  projects: readonly RepoSearchProject[],
): string => {
  const requestedRoot = canonicalPath(projectRoot);
  const candidates = projects
    .flatMap((project) =>
      (project.rootPath ?? '')
        .split('\n')
        .filter((root) => root && containsPath(canonicalPath(root), requestedRoot))
        .map((root) => ({ name: project.name, root: canonicalPath(root) })),
    )
    .sort((left, right) => right.root.length - left.root.length);
  const best = candidates[0];
  if (!best) {
    throw new Error(
      `No repo-search project has an explicit indexed root for ${requestedRoot}. Index the intended project first; do not guess from parent directories or project names.`,
    );
  }
  if (
    candidates.some(
      (candidate) => candidate.root.length === best.root.length && candidate.name !== best.name,
    )
  ) {
    throw new Error(
      `Multiple repo-search projects match ${requestedRoot} at the same root depth. Resolve the duplicate index mapping before starting active lifecycle.`,
    );
  }
  return best.name;
};

const sectionRows = (text: string, section: 'projects' | 'results'): readonly string[] => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trim().startsWith(`${section}: `));
  if (start < 0) {
    return [];
  }
  const rows: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || /^[a-z_]+: /u.test(trimmed)) {
      break;
    }
    if (line.startsWith('  ')) {
      rows.push(trimmed);
    }
  }
  return rows;
};

/** Parses the backend `list_projects` table. */
export const parseListProjects = (text: string): readonly RepoSearchProject[] =>
  sectionRows(text, 'projects')
    .map(tokenizeBackendRow)
    .flatMap((tokens) => {
      const name = tokens[0];
      if (!name) {
        return [];
      }
      return [{ branch: tokens[2] ?? null, name, rootPath: tokens[1] ?? null }];
    });

/** Parses the backend `search_code` result table. */
export const parseSearchCode = (text: string): ParsedSearchCode => ({
  hasMore: /^has_more:\s*true$/mu.test(text),
  rows: sectionRows(text, 'results')
    .map(tokenizeBackendRow)
    .flatMap((tokens) => {
      const row = parsedRow(tokens, false);
      return row ? [row] : [];
    }),
});

/** Parses the backend `search_graph` result table. */
export const parseSearchGraph = (text: string): ParsedSearchGraph => ({
  hasMore: /^has_more:\s*true$/mu.test(text),
  rows: sectionRows(text, 'results')
    .map(tokenizeBackendRow)
    .flatMap((tokens) => {
      const row = parsedRow(tokens, true);
      return row ? [row] : [];
    }),
});

export const resolveRepoSearchIndex = async (
  transport: RepoSearchTransport,
  root: string,
): Promise<{ readonly attempt: SearchAttempt; readonly index: string | null }> => {
  const listed = await callAttempt(transport, backendCall('list_projects', {}), 'resolve-index');
  try {
    return {
      attempt: listed.attempt,
      index: repoSearchProjectForRoot(root, parseListProjects(listed.result.text)),
    };
  } catch (error) {
    return {
      attempt: {
        ...listed.attempt,
        detail: errorMessage(error),
        status: 'error',
      },
      index: null,
    };
  }
};
