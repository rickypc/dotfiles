import { dirname } from 'node:path';
import type { FileSystem } from '../../filesystem.js';
import { writeText } from '../../filesystem.js';

import { ledgerPathFor, scaffoldLedger, taskSlugProblem } from './paths.js';

export interface InitLedgerInput {
  readonly agentsRoot: string;
  readonly fileSystem: FileSystem;
  readonly taskSlug: string;
  readonly workspaceSlug: string;
}

export interface LedgerInitReceipt {
  readonly ledgerPath: string;
  readonly status: 'created';
  readonly taskFolder: string;
}

/** Creates the purge-safe task folder and the ledger with its mandatory resume header. */
export const initLedger = async (input: InitLedgerInput): Promise<LedgerInitReceipt> => {
  const problem = taskSlugProblem(input.taskSlug);
  if (problem !== undefined) {
    throw new Error(`Cannot create a ledger: ${problem}.`);
  }
  const ledgerPath = ledgerPathFor(input.agentsRoot, input.workspaceSlug, input.taskSlug);
  if (await input.fileSystem.exists(ledgerPath)) {
    throw new Error(`Ledger already exists: ${ledgerPath}`);
  }
  await writeText(
    input.fileSystem,
    ledgerPath,
    scaffoldLedger({ ledgerPath, taskSlug: input.taskSlug, workspaceSlug: input.workspaceSlug }),
  );
  return { ledgerPath, status: 'created', taskFolder: dirname(ledgerPath) };
};
