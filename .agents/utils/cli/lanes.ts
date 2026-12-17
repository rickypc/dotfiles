export interface LaneDeclaration {
  readonly cost: 'gpu' | 'static';
  readonly id: string;
  readonly summary: string;
}

export const laneSummary = (lane: LaneDeclaration): string =>
  `  --lane ${lane.id}  [${lane.cost}] ${lane.summary}`;

export const laneList = (lanes: readonly LaneDeclaration[]): readonly string[] =>
  lanes.map(laneSummary);
