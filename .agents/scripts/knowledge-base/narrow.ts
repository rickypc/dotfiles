/**
 * knowledge-base/narrow.ts - the default `search` answer: at most three concepts, each with its
 * title, path, description and one short highlight, taken from the project scope and `shared`
 * only. A full body is a separate, explicit `read`; the raw discovery payload is never printed.
 */
import type { FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';
import type { KnowledgeSearchResult } from './search.js';
export interface NarrowConcept {
  readonly description: string;
  readonly highlight: string;
  readonly path: string;
  readonly title: string;
  readonly type: string;
}
export interface NarrowReceipt {
  readonly concepts: readonly NarrowConcept[];
  readonly more: number;
  readonly query: string;
  readonly scopes: readonly string[];
  readonly total: number;
}
export const MAX_CONCEPTS = 3;
const HIGHLIGHT_CHARACTERS = 160;
const frontmatterPattern = /^---\n[\s\S]*?\n---\n?/u;
/** The body line that holds the most query words (the first one on a tie), shortened. */
export const highlightOf = (content: string, query: string): string => {
  const tokens = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const lines = content
    .replace(frontmatterPattern, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  let best = '';
  let bestHits = -1;
  for (const line of lines) {
    const hits = tokens.filter((token) => line.toLowerCase().includes(token)).length;
    if (hits > bestHits) {
      best = line;
      bestHits = hits;
    }
  }
  return best.slice(0, HIGHLIGHT_CHARACTERS);
};
/** Keeps the matches inside the given scopes (project first), takes three and adds highlights. */
export const narrowConcepts = async (
  fileSystem: FileSystem,
  request: {
    readonly kbRoot: string;
    readonly matches: readonly KnowledgeSearchResult[];
    readonly query: string;
    readonly scopes: readonly string[];
  },
): Promise<{
  readonly receipt: NarrowReceipt;
  readonly shown: readonly KnowledgeSearchResult[];
}> => {
  const inScope = request.scopes.flatMap((scope) =>
    request.matches.filter((match) => match.path.startsWith(`${scope}/`)),
  );
  const shown = inScope.slice(0, MAX_CONCEPTS);
  const concepts = await Promise.all(
    shown.map(
      async (match): Promise<NarrowConcept> => ({
        description: match.description,
        highlight: highlightOf(
          await readText(fileSystem, `${request.kbRoot.replace(/\/$/u, '')}/${match.path}`),
          request.query,
        ),
        path: match.path,
        title: match.title,
        type: match.type,
      }),
    ),
  );
  return {
    receipt: {
      concepts,
      more: inScope.length - shown.length,
      query: request.query,
      scopes: request.scopes,
      total: inScope.length,
    },
    shown,
  };
};
export const renderNarrow = (receipt: NarrowReceipt): string =>
  [
    `kb search "${receipt.query}" (scopes: ${receipt.scopes.join(', ')}): ${receipt.concepts.length} of ${receipt.total}`,
    ...receipt.concepts.flatMap((concept, index) => [
      `${index + 1}. ${concept.title} | ${concept.path} | ${concept.description}`,
      `   > ${concept.highlight}`,
    ]),
    ...(receipt.more > 0
      ? [
          `${receipt.more} more match(es); narrow the query or read one with: knowledge-base read <kb-root> <path>`,
        ]
      : []),
  ].join('\n');
