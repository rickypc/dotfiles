/**
 * The loom engine: one registry, one runner, one measurement shape.
 *
 * `measureDocument` runs the selected lanes over one document. Every lane reads the same source text,
 * so a lane reports the same findings whichever other lanes were selected; the measurement's
 * `candidate` is the rewrite a lane produced, when one did. Every lane returns the same shape, so a
 * caller that renders a measurement never needs to know which lane produced it.
 */

import type { LaneDeclaration } from '../../utils/cli/lanes.js';
import { LANE_FUNCTIONS, type LaneContext } from './lanes.js';

export interface DocumentMeasurement {
  readonly candidate: string;
  readonly lanes: readonly LaneRun[];
  readonly source: string;
}

export interface LaneRun {
  readonly escalations: readonly string[];
  readonly findings: readonly string[];
  readonly id: string;
}

export const LANE_DECLARATIONS: readonly LaneDeclaration[] = [
  {
    cost: 'static',
    id: 'condense',
    summary: 'Shrink the document to the band and report the token delta.',
  },
  { cost: 'static', id: 'deslop', summary: 'Block AI-smell filler and protected-span violations.' },
  {
    cost: 'static',
    id: 'guard',
    summary: 'Structural gate: line budget, reflow band, hidden characters, matrix guards.',
  },
  {
    cost: 'static',
    id: 'notice',
    summary: 'Prose cues and hidden characters carried by the text.',
  },
];

export const escalationsOf = (measurement: DocumentMeasurement): readonly string[] =>
  measurement.lanes.flatMap((lane) => lane.escalations);

export const findingsOf = (measurement: DocumentMeasurement): readonly string[] =>
  measurement.lanes.flatMap((lane) => lane.findings);

export const laneIds = (lanes: readonly LaneDeclaration[]): readonly string[] =>
  lanes.map((lane) => lane.id);

export const measureDocument = (
  text: string,
  ids: readonly string[],
  context: LaneContext = {},
): DocumentMeasurement => {
  const lanes: LaneRun[] = [];
  let candidate = text;
  for (const id of ids) {
    const lane = LANE_FUNCTIONS[id];
    if (lane === undefined) {
      lanes.push({ escalations: [], findings: [`Unknown lane "${id}".`], id });
      continue;
    }
    const outcome = lane(text, context);
    lanes.push({ escalations: outcome.escalations, findings: outcome.findings, id });
    if (outcome.candidate !== text) {
      candidate = outcome.candidate;
    }
  }
  return { candidate, lanes, source: text };
};
