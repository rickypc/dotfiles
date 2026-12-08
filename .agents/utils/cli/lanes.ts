/**
 * The lane standard: one selection grammar shared by every multi-lane command.
 *
 * A lane is a measurement dimension a command can run over its target. The selection grammar is
 * fixed: `--lane <id>` (repeatable or comma-separated) selects exactly the named lanes, `--all`
 * selects every declared lane, and neither selects the lanes that need no model call. A lane whose
 * cost is a model call therefore never runs unless the caller asks for it by id or by `--all`.
 */

import type { OptionValue } from './declaration.js';
import { UsageError } from './usage-error.js';

export interface LaneDeclaration {
  readonly cost: 'gpu' | 'static';
  readonly id: string;
  readonly summary: string;
}

export const availableLanes = (lanes: readonly LaneDeclaration[]): string =>
  lanes.map((lane) => lane.id).join(', ');

export const laneSummary = (lane: LaneDeclaration): string =>
  `  --lane ${lane.id}  [${lane.cost}] ${lane.summary}`;

export const laneList = (lanes: readonly LaneDeclaration[]): readonly string[] =>
  lanes.map(laneSummary);

const repeats = (value: OptionValue): readonly string[] => {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry));
  }
  return value === undefined || typeof value === 'boolean' ? [] : [String(value)];
};

export const laneTokens = (value: OptionValue): readonly string[] => {
  const seen = new Set<string>();
  for (const repeat of repeats(value)) {
    for (const token of repeat.split(',')) {
      const trimmed = token.trim();
      if (trimmed !== '') {
        seen.add(trimmed);
      }
    }
  }
  return [...seen];
};

export const staticLanes = (lanes: readonly LaneDeclaration[]): readonly LaneDeclaration[] =>
  lanes.filter((lane) => lane.cost === 'static');

const uniqueLanes = (
  ids: readonly string[],
  lanes: readonly LaneDeclaration[],
): readonly LaneDeclaration[] => {
  const byId = new Map(lanes.map((lane) => [lane.id, lane] as const));
  const found: LaneDeclaration[] = [];
  for (const id of ids) {
    const lane = byId.get(id);
    if (lane === undefined) {
      throw new UsageError(`Unknown lane "${id}". Expected one of: ${availableLanes(lanes)}.`);
    }
    if (!found.some((entry) => entry.id === id)) {
      found.push(lane);
    }
  }
  return found;
};

export const selectedLanes = (
  values: Readonly<Record<string, OptionValue>>,
  lanes: readonly LaneDeclaration[],
): readonly LaneDeclaration[] => {
  if (lanes.length === 0) {
    return [];
  }
  if (values.all === true) {
    return [...lanes];
  }
  const ids = laneTokens(values.lane);
  if (ids.length > 0) {
    return uniqueLanes(ids, lanes);
  }
  const fallback = staticLanes(lanes);
  return fallback.length > 0 ? fallback : [...lanes];
};
