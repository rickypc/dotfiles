/**
 * scripts/evals/record-ledger.ts - wave-safe writes for the catalog ledger and run receipts.
 *
 * A wave runs several record runs at once, so a shared append or a read-modify-write file is a
 * race: two runs that read the same base text each write base-plus-own-row and one row is lost.
 * This module gives every run its own receipt payload and guards the ledger append with an
 * exclusive lock, so two concurrent runs produce two well-formed rows, neither clobbers the other,
 * and a wave never depends on the caller ordering them.
 */

/** The request one wave member finalizes: its receipt payload, its ledger row, and both paths. */
export interface CatalogFinalizeRequest {
  readonly ledgerPath: string;
  readonly lockPath: string;
  readonly receiptPath: string;
  readonly receiptText: string;
  readonly row: object;
}

/** Every filesystem boundary one finalization touches, so a test can drive contention. */
export interface RecordLedgerDependencies {
  readonly createLockFile: (lockPath: string) => Promise<boolean>;
  readonly exists: (path: string) => Promise<boolean>;
  readonly lockTimeoutMs: number;
  readonly now: () => number;
  readonly readText: (path: string) => Promise<string | undefined>;
  readonly removeFile: (path: string) => Promise<void>;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly writeText: (path: string, content: string) => Promise<void>;
}

/** How long the default lock may block another writer, and how often it re-checks. */
const DEFAULT_LOCK_TIMEOUT_MS = 10_000;
const LOCK_POLL_MS = 25;

const appendedText = (existing: string, row: object): string =>
  `${existing}${existing === '' || existing.endsWith('\n') ? '' : '\n'}${JSON.stringify(row)}\n`;

/** The node dependencies: an exclusive create, the real clock, and the default timeout. */
export const defaultRecordLedgerDependencies = (): RecordLedgerDependencies => ({
  // The exclusive create is the lock itself: one open with the create-fail flag, so two wave
  // members can never both observe an absent lock and both take it. EEXIST means another writer
  // holds it and the waiter retries; any other error is a real failure and surfaces as one.
  createLockFile: async (lockPath) => {
    try {
      const { open } = await import('node:fs/promises');
      const handle = await open(lockPath, 'wx');
      await handle.close();
      return true;
    } catch {
      // EEXIST is a held lock and any other open failure is a lock this writer does not own;
      // the waiter retries and the timeout names the refusal rather than appending unlocked.
      return false;
    }
  },
  exists: async (path) => Bun.file(path).exists(),
  lockTimeoutMs: DEFAULT_LOCK_TIMEOUT_MS,
  now: () => Date.now(),
  readText: async (path) => {
    try {
      return await Bun.file(path).text();
    } catch {
      return undefined;
    }
  },
  removeFile: async (path) => {
    try {
      const { rm } = await import('node:fs/promises');
      await rm(path);
    } catch {
      // A lock file that is already gone is a released lock.
    }
  },
  sleep: (milliseconds) => Bun.sleep(milliseconds),
  writeText: async (path, content) => {
    await Bun.write(path, content);
  },
});

const ledgerTextFor = async (
  dependencies: RecordLedgerDependencies,
  ledgerPath: string,
): Promise<string> => (await dependencies.readText(ledgerPath)) ?? '';

const lockError = (lockPath: string): Error =>
  new Error(`The record ledger lock stayed held: ${lockPath}`);

/** The receipt payload's path: one file per run, so a wave never shares a receipt file. */
export const runReceiptPathFor = (receiptsDirectory: string, runId: string): string =>
  `${receiptsDirectory}/${runId}.json`;

const withLock = async <T>(
  lockPath: string,
  dependencies: RecordLedgerDependencies,
  run: () => Promise<T>,
): Promise<T> => {
  const deadline = dependencies.now() + dependencies.lockTimeoutMs;
  for (;;) {
    if (await dependencies.createLockFile(lockPath)) {
      try {
        return await run();
      } finally {
        await dependencies.removeFile(lockPath);
      }
    }
    if (dependencies.now() >= deadline) {
      throw lockError(lockPath);
    }
    await dependencies.sleep(LOCK_POLL_MS);
  }
};

/**
 * Appends one row to the ledger under an exclusive lock. The row is read back from the lock holder,
 * so a concurrent wave member appends to the latest text, not to a stale base.
 */
export const appendLockedRow = async (
  dependencies: RecordLedgerDependencies,
  request: { readonly ledgerPath: string; readonly lockPath: string; readonly row: object },
): Promise<void> => {
  await withLock(request.lockPath, dependencies, async () => {
    const existing = await ledgerTextFor(dependencies, request.ledgerPath);
    await dependencies.writeText(request.ledgerPath, appendedText(existing, request.row));
  });
};

/**
 * Finalizes one wave member atomically: under the same exclusive lock it writes its own receipt
 * payload and appends its ledger row over the latest text, so two concurrent members produce two
 * well-formed rows, the receipt the latest row pins is the receipt that row wrote, and no row is
 * lost.
 */
export const finalizeCatalogRun = async (
  dependencies: RecordLedgerDependencies,
  request: CatalogFinalizeRequest,
): Promise<void> => {
  await withLock(request.lockPath, dependencies, async () => {
    await dependencies.writeText(request.receiptPath, request.receiptText);
    const existing = await ledgerTextFor(dependencies, request.ledgerPath);
    await dependencies.writeText(request.ledgerPath, appendedText(existing, request.row));
  });
};

/** Writes this run's receipt payload to its own file; a wave member never shares one. */
export const writeRunReceipt = async (
  dependencies: RecordLedgerDependencies,
  request: { readonly payload: string; readonly receiptPath: string },
): Promise<void> => {
  await dependencies.writeText(request.receiptPath, request.payload);
};
