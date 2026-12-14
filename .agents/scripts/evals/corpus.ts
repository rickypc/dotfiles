/**
 * scripts/evals/corpus.ts - the one owner of the corpus room's location and its legacy alias.
 *
 * The frozen data room moved from `evals/` to `corpus/` on 2026-12-13 so the engine and the room
 * it reads never again share a name. Every live reference resolves through `corpusRoot` or
 * `corpusPathFor`, and every path recorded inside a frozen row before the rename resolves through
 * `corpusRelativeForRecorded` or `corpusPathForRecorded`, which rewrite the recorded `evals/`
 * prefix and leave every other path untouched. A recorded row therefore keeps its exact bytes
 * while still resolving against the room that exists now.
 */

import { join } from 'node:path';

/** The room name the corpus was renamed to. */
export const CORPUS_DIRECTORY = 'corpus';

/** The room name recorded inside every frozen row written before the rename. */
export const RECORDED_CORPUS_DIRECTORY = 'evals';

/** The corpus room of one agents root. */
export const corpusRoot = (agentsRoot: string): string => join(agentsRoot, CORPUS_DIRECTORY);

/** One path inside the corpus room, from the agents root and its room-relative segments. */
export const corpusPathFor = (agentsRoot: string, ...segments: readonly string[]): string =>
  join(corpusRoot(agentsRoot), ...segments);

/** Rewrites an absolute path recorded under the old room, and returns every other path unchanged. */
export const corpusPathForRecorded = (agentsRoot: string, recorded: string): string => {
  const legacyPrefix = `${agentsRoot}/${RECORDED_CORPUS_DIRECTORY}/`;
  return recorded.startsWith(legacyPrefix)
    ? join(corpusRoot(agentsRoot), recorded.slice(legacyPrefix.length))
    : recorded;
};

const isPhysicalRelative = (value: string): boolean =>
  value === CORPUS_DIRECTORY || value.startsWith(`${CORPUS_DIRECTORY}/`);

const isRecordedRelative = (value: string): boolean =>
  value === RECORDED_CORPUS_DIRECTORY || value.startsWith(`${RECORDED_CORPUS_DIRECTORY}/`);

const recordedFromPhysical = (value: string): string =>
  value === CORPUS_DIRECTORY
    ? RECORDED_CORPUS_DIRECTORY
    : `${RECORDED_CORPUS_DIRECTORY}/${value.slice(CORPUS_DIRECTORY.length + 1)}`;

const recordedRelative = (value: string): string =>
  value === RECORDED_CORPUS_DIRECTORY
    ? CORPUS_DIRECTORY
    : `${CORPUS_DIRECTORY}/${value.slice(RECORDED_CORPUS_DIRECTORY.length + 1)}`;

/**
 * Rewrites a room-relative path recorded inside a frozen row - `evals/skills/demo/cases.jsonl`
 * becomes `corpus/skills/demo/cases.jsonl` - and returns every other value unchanged, because a
 * recorded source-document or receipt path never moved.
 */
export const corpusRelativeForRecorded = (recorded: string): string =>
  isRecordedRelative(recorded) ? recordedRelative(recorded) : recorded;

/**
 * The inverse of `corpusRelativeForRecorded`: rewrites a room-relative path the corpus room now
 * holds - `corpus/skills/demo/cases.jsonl` becomes `evals/skills/demo/cases.jsonl` - so a writer
 * keeps recording the namespace frozen rows are written in, and returns every other value
 * unchanged.
 */
export const recordedRelativeFor = (physical: string): string =>
  isPhysicalRelative(physical) ? recordedFromPhysical(physical) : physical;
