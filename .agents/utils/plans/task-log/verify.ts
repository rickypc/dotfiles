import type { FileSystem } from '../../filesystem.js';
import { readText } from '../../filesystem.js';

import { type LedgerParse, parseLedger } from './paths.js';

export interface LedgerVerifyReceipt extends LedgerParse {
  readonly ledgerExists: boolean;
  readonly ledgerPath: string;
  readonly recoveryRecipe: readonly string[];
  readonly status: 'verified' | 'unverified';
}

/**
 * Walks every path the ledger references and returns the recovery recipe, so the ledger is
 * trustworthy rather than aspirational. A missing path is reported, never fatal.
 */
export const verifyLedger = async (
  fileSystem: FileSystem,
  ledgerPath: string,
): Promise<LedgerVerifyReceipt> => {
  if (!ledgerPath.startsWith('/')) {
    throw new Error(`The ledger path must be absolute: ${ledgerPath}`);
  }
  const exists = async (path: string): Promise<boolean> =>
    path.startsWith('/') ? fileSystem.exists(path) : false;
  const ledgerExists = await exists(ledgerPath);
  if (!ledgerExists) {
    return {
      ledgerExists: false,
      ledgerPath,
      locations: [],
      recipe: { commands: [], verified: false },
      recoveryRecipe: [],
      status: 'unverified',
    };
  }
  const parsed = await parseLedger(await readText(fileSystem, ledgerPath), exists);
  return {
    ...parsed,
    ledgerExists: true,
    ledgerPath,
    recoveryRecipe: parsed.recipe.commands,
    status: parsed.recipe.verified ? 'verified' : 'unverified',
  };
};
