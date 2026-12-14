export type JoinPath = (...parts: readonly string[]) => string;

export interface SkillHistoryPathInput {
  readonly legacyRoot: string;
  readonly overrideRoot?: string;
  readonly ownerRoot?: string;
  readonly skillName: string;
}

/** Where a skill's training ledger lives; snapshots are not here, they live in the snapshot store. */
export const skillLedgerPathFor = (input: SkillHistoryPathInput, joinPath: JoinPath): string => {
  if (input.overrideRoot === undefined && input.ownerRoot !== undefined) {
    return joinPath(input.ownerRoot, 'ledger.jsonl');
  }
  return joinPath(input.overrideRoot ?? input.legacyRoot, `${input.skillName}.json`);
};
