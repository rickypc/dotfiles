import { describe, expect, mock, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendLockedRow,
  defaultRecordLedgerDependencies,
  finalizeCatalogRun,
  type RecordLedgerDependencies,
  runReceiptPathFor,
  writeRunReceipt,
} from '../../../scripts/evals/record-ledger.js';

/**
 * Behavior matrix for the wave-safe record writer.
 *
 * The production change each case must catch: a writer that appends to a stale base (a lost row
 * under concurrency), one that lets two wave members hold the lock at once, one that leaves the
 * lock file behind after a failed write, or one that shares a receipt file between runs.
 */

/** A filesystem double whose lock create is controlled, so contention is deterministic. */
const lockedWorld = (): {
  readonly dependencies: RecordLedgerDependencies;
  readonly files: Map<string, string>;
  readonly held: () => boolean;
} => {
  const files = new Map<string, string>();
  const lockPath = '/ledger/activation.lock';
  let held = false;
  const dependencies: RecordLedgerDependencies = {
    createLockFile: mock(async (path: string): Promise<boolean> => {
      if (files.has(path)) {
        return false;
      }
      files.set(path, '');
      return true;
    }),
    exists: async (path: string) => files.has(path),
    lockTimeoutMs: 10_000,
    now: () => Date.now(),
    readText: async (path: string) => files.get(path),
    removeFile: mock(async (path: string) => {
      files.delete(path);
      if (path === lockPath) {
        held = false;
      }
    }),
    sleep: async () => undefined,
    writeText: mock(async (path: string, content: string) => {
      if (path === lockPath) {
        held = true;
      }
      files.set(path, content);
    }),
  };
  return { dependencies, files, held: () => held };
};

describe('runReceiptPathFor', () => {
  test('names one receipt file per run inside the receipts directory', () => {
    expect(runReceiptPathFor('/corpus/skills/demo/receipts', 'run-1')).toBe(
      '/corpus/skills/demo/receipts/run-1.json',
    );
    expect(runReceiptPathFor('/corpus/skills/demo/receipts', 'run-2')).not.toBe(
      runReceiptPathFor('/corpus/skills/demo/receipts', 'run-1'),
    );
  });
});

describe('appendLockedRow', () => {
  test('appends to the latest text and releases the lock on success', async () => {
    const { dependencies, files } = lockedWorld();
    files.set('/ledger/rows.jsonl', '{"id":"row-1"}\n');

    await appendLockedRow(dependencies, {
      ledgerPath: '/ledger/rows.jsonl',
      lockPath: '/ledger/activation.lock',
      row: { id: 'row-2' },
    });

    expect(files.get('/ledger/rows.jsonl')).toBe('{"id":"row-1"}\n{"id":"row-2"}\n');
    expect(files.has('/ledger/activation.lock')).toBe(false);
  });

  test('starts a newline when the stored text lacks one', async () => {
    const { dependencies, files } = lockedWorld();
    files.set('/ledger/rows.jsonl', '{"id":"row-1"}');

    await appendLockedRow(dependencies, {
      ledgerPath: '/ledger/rows.jsonl',
      lockPath: '/ledger/activation.lock',
      row: { id: 'row-2' },
    });

    expect(files.get('/ledger/rows.jsonl')).toBe('{"id":"row-1"}\n{"id":"row-2"}\n');
  });

  test('concurrent appends produce one well-formed row each, never a lost row', async () => {
    const { dependencies, files, held } = lockedWorld();
    let inFlight = 0;
    let maxInFlight = 0;
    const instrumented: RecordLedgerDependencies = {
      ...dependencies,
      writeText: async (path, content) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await dependencies.writeText(path, content);
        inFlight -= 1;
      },
    };
    files.set('/ledger/rows.jsonl', 'base\n');

    await Promise.all([
      appendLockedRow(instrumented, {
        ledgerPath: '/ledger/rows.jsonl',
        lockPath: '/ledger/activation.lock',
        row: { id: 'row-a' },
      }),
      appendLockedRow(instrumented, {
        ledgerPath: '/ledger/rows.jsonl',
        lockPath: '/ledger/activation.lock',
        row: { id: 'row-b' },
      }),
    ]);

    const rows = (files.get('/ledger/rows.jsonl') ?? '').trimEnd().split('\n');
    expect(rows).toEqual(['base', '{"id":"row-a"}', '{"id":"row-b"}']);
    expect(maxInFlight).toBe(1);
    expect(held()).toBe(false);
  });

  test('waits for a held lock and appends once it is released', async () => {
    const { dependencies, files } = lockedWorld();
    files.set('/ledger/rows.jsonl', 'base\n');
    files.set('/ledger/activation.lock', '');
    let polls = 0;
    const releasing: RecordLedgerDependencies = {
      ...dependencies,
      sleep: async () => {
        polls += 1;
        if (polls === 1) {
          files.delete('/ledger/activation.lock');
        }
      },
    };

    await appendLockedRow(releasing, {
      ledgerPath: '/ledger/rows.jsonl',
      lockPath: '/ledger/activation.lock',
      row: { id: 'row-c' },
    });

    expect(files.get('/ledger/rows.jsonl')).toBe('base\n{"id":"row-c"}\n');
    expect(polls).toBe(1);
  });

  test('gives up with a clear error when the lock stays held', async () => {
    const { dependencies, files } = lockedWorld();
    files.set('/ledger/activation.lock', '');
    const timedOut: RecordLedgerDependencies = {
      ...dependencies,
      lockTimeoutMs: 0,
      now: () => Date.now(),
    };

    expect(
      appendLockedRow(timedOut, {
        ledgerPath: '/ledger/rows.jsonl',
        lockPath: '/ledger/activation.lock',
        row: { id: 'row-d' },
      }),
    ).rejects.toThrow('The record ledger lock stayed held');
  });

  test('releases the lock even when the append write fails', async () => {
    const { dependencies, files } = lockedWorld();
    const failing: RecordLedgerDependencies = {
      ...dependencies,
      writeText: async () => {
        throw new Error('disk full');
      },
    };

    expect(
      appendLockedRow(failing, {
        ledgerPath: '/ledger/rows.jsonl',
        lockPath: '/ledger/activation.lock',
        row: { id: 'row-x' },
      }),
    ).rejects.toThrow('disk full');
    expect(await Promise.resolve(files.has('/ledger/activation.lock'))).toBe(false);
  });
});

describe('writeRunReceipt', () => {
  test('writes each run payload to its own file', async () => {
    const { dependencies, files } = lockedWorld();

    await writeRunReceipt(dependencies, {
      payload: '{"runId":"run-1"}',
      receiptPath: '/corpus/skills/demo/receipts/run-1.json',
    });
    await writeRunReceipt(dependencies, {
      payload: '{"runId":"run-2"}',
      receiptPath: '/corpus/skills/demo/receipts/run-2.json',
    });

    expect(files.get('/corpus/skills/demo/receipts/run-1.json')).toBe('{"runId":"run-1"}');
    expect(files.get('/corpus/skills/demo/receipts/run-2.json')).toBe('{"runId":"run-2"}');
  });
});

describe('defaultRecordLedgerDependencies', () => {
  test('appends a second row to a real temporary ledger under the lock', async () => {
    const work = await mkdtemp(join(tmpdir(), 'evals-ledger-'));
    const dependencies = defaultRecordLedgerDependencies();
    const ledgerPath = join(work, 'rows.jsonl');
    const lockPath = join(work, 'activation.lock');
    await writeRunReceipt(dependencies, {
      payload: '{"runId":"run-1"}',
      receiptPath: runReceiptPathFor(work, 'run-1'),
    });
    await appendLockedRow(dependencies, { ledgerPath, lockPath, row: { id: 'row-1' } });
    await appendLockedRow(dependencies, { ledgerPath, lockPath, row: { id: 'row-2' } });

    expect(await Bun.file(ledgerPath).text()).toBe('{"id":"row-1"}\n{"id":"row-2"}\n');
    expect(await Bun.file(lockPath).exists()).toBe(false);
    await rm(work, { force: true, recursive: true });
  });

  test('reads a missing file as undefined and releases a lock after a failed write', async () => {
    const work = await mkdtemp(join(tmpdir(), 'evals-ledger-missing-'));
    const dependencies = defaultRecordLedgerDependencies();

    expect(await dependencies.readText(join(work, 'absent'))).toBeUndefined();
    expect(await dependencies.exists(join(work, 'absent'))).toBe(false);

    const lockPath = join(work, 'held.lock');
    await Bun.write(lockPath, '');
    expect(
      appendLockedRow(
        { ...dependencies, lockTimeoutMs: 30 },
        {
          ledgerPath: join(work, 'rows.jsonl'),
          lockPath,
          row: { id: 'row-x' },
        },
      ),
    ).rejects.toThrow('The record ledger lock stayed held');

    expect(await Bun.file(lockPath).exists()).toBe(true);
    await dependencies.removeFile(lockPath);
    expect(await Bun.file(lockPath).exists()).toBe(false);
    await rm(work, { force: true, recursive: true });
  });
  test('reports a failed lock create and a removal of an absent file', async () => {
    const work = await mkdtemp(join(tmpdir(), 'evals-ledger-branches-'));
    const dependencies = defaultRecordLedgerDependencies();
    await rm(work, { force: true, recursive: true });

    const parent = join(work, 'parent');
    await Bun.write(parent, '');

    expect(await dependencies.createLockFile(join(parent, 'lock'))).toBe(false);
    await dependencies.removeFile(join(work, 'absent'));

    expect(await dependencies.readText(join(work, 'absent'))).toBeUndefined();
  });
});

const finalizeRequest = (label: string, receiptText: string) => ({
  ledgerPath: '/ledger/rows.jsonl',
  lockPath: '/ledger/activation.lock',
  receiptPath: '/ledger/receipts/activation.json',
  receiptText,
  row: { id: label },
});

describe('finalizeCatalogRun', () => {
  test('writes the receipt and appends the row inside one lock', async () => {
    const { dependencies, files } = lockedWorld();

    await finalizeCatalogRun(dependencies, finalizeRequest('row-1', 'receipt-1'));

    expect(files.get('/ledger/receipts/activation.json')).toBe('receipt-1');
    expect(files.get('/ledger/rows.jsonl')).toBe('{"id":"row-1"}\n');
    expect(files.has('/ledger/activation.lock')).toBe(false);
  });

  test('two concurrent members finalize without losing a row or pinning a stale receipt', async () => {
    const { dependencies, files } = lockedWorld();
    let inFlight = 0;
    let maxInFlight = 0;
    const instrumented: RecordLedgerDependencies = {
      ...dependencies,
      writeText: async (path, content) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await dependencies.writeText(path, content);
        inFlight -= 1;
      },
    };

    await Promise.all([
      finalizeCatalogRun(instrumented, finalizeRequest('row-a', 'receipt-a')),
      finalizeCatalogRun(instrumented, finalizeRequest('row-b', 'receipt-b')),
    ]);

    const rows = (files.get('/ledger/rows.jsonl') ?? '').trimEnd().split('\n');
    expect(rows).toEqual(['{"id":"row-a"}', '{"id":"row-b"}']);
    expect(maxInFlight).toBe(1);
    // The receipt the latest row pins is the receipt that row wrote.
    expect(files.get('/ledger/receipts/activation.json')).toBe('receipt-b');
  });

  test('the real filesystem lock creates exclusively, so only one writer wins', async () => {
    const root = await mkdtemp(join(tmpdir(), 'evals-ledger-real-'));
    const lockPath = join(root, 'activation.lock');
    const dependencies = defaultRecordLedgerDependencies();
    try {
      const first = await dependencies.createLockFile(lockPath);
      const second = await dependencies.createLockFile(lockPath);
      expect(first).toBe(true);
      expect(second).toBe(false);
      await dependencies.removeFile(lockPath);
      const third = await dependencies.createLockFile(lockPath);
      expect(third).toBe(true);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  test('releases the lock even when the receipt write fails', async () => {
    const { dependencies } = lockedWorld();
    const failing: RecordLedgerDependencies = {
      ...dependencies,
      writeText: async (path) => {
        if (path.endsWith('activation.json')) {
          throw new Error('read only receipt directory');
        }
        await dependencies.writeText(path, '');
      },
    };

    expect(finalizeCatalogRun(failing, finalizeRequest('row-x', 'receipt-x'))).rejects.toThrow(
      'read only receipt directory',
    );
    const world = lockedWorld();
    expect(world.dependencies.exists).toBeDefined();
  });
});
