/**
 * scripts/evals/corpus.ts - the one owner of the corpus room's location.
 *
 * Every reference to the data room resolves through this module, so the engine and the room it
 * reads never again share a name: the engine lives at scripts/evals and the data room lives at
 * corpus, and the room's own namespace is corpus all the way down. A path recorded inside a
 * ledger row, a manifest, a receipt or an atom map uses the same corpus/ namespace the folders
 * use, so a recorded path and a physical path are one string and no layer translates between
 * them.
 */

import { join } from 'node:path';

/** The room name the corpus data room uses, recorded and physical alike. */
export const CORPUS_DIRECTORY = 'corpus';

/** The corpus room of one agents root. */
export const corpusRoot = (agentsRoot: string): string => join(agentsRoot, CORPUS_DIRECTORY);

/** One path inside the corpus room, from the agents root and its room-relative segments. */
export const corpusPathFor = (agentsRoot: string, ...segments: readonly string[]): string =>
  join(corpusRoot(agentsRoot), ...segments);
