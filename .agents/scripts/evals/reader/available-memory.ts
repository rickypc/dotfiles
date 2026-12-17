// Node-safe: the promptfoo provider loads this module under Node, so it imports only node modules.
import { execFileSync } from 'node:child_process';
import { freemem } from 'node:os';

export interface AvailableMemoryDeps {
  readonly freeBytes: () => number;
  readonly platform: string;
  readonly vmStat: () => string;
}
const PAGE_SIZE = /page size of (\d+) bytes/u;
const pagesOf = (text: string, label: string): number =>
  Number(new RegExp(`^Pages ${label}:\\s+(\\d+)\\.`, 'mu').exec(text)?.[1] ?? 0);
/** Free plus inactive pages of a `vm_stat` listing, in bytes; undefined when the listing is not one. */
export const reclaimableBytes = (text: string): number | undefined => {
  const pageSize = Number(PAGE_SIZE.exec(text)?.[1]);
  return Number.isFinite(pageSize) && pageSize > 0
    ? (pagesOf(text, 'free') + pagesOf(text, 'inactive')) * pageSize
    : undefined;
};
const systemDeps: AvailableMemoryDeps = {
  freeBytes: () => freemem(),
  platform: process.platform,
  vmStat: () => execFileSync('vm_stat', { encoding: 'utf8', timeout: 2000 }),
};
/**
 * The memory a new task can take: on macOS `os.freemem()` counts only fully free pages, so the
 * inactive pages the system gives back on demand are added; elsewhere, or when `vm_stat` fails,
 * the plain free figure stands. The result is never below the plain free figure.
 */
export const availableMemory = (deps: AvailableMemoryDeps = systemDeps): number => {
  const free = deps.freeBytes();
  if (deps.platform !== 'darwin') {
    return free;
  }
  try {
    return Math.max(free, reclaimableBytes(deps.vmStat()) ?? 0);
  } catch {
    return free;
  }
};
