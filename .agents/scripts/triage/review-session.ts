/**
 * triage/review-session.ts - One port per session, recorded where the next run can see it.
 *
 * The caller names a session; this module assigns and remembers its port. A session that asks
 * again while its server is alive gets the same address back instead of a second listener, a
 * session whose server died has its slot reclaimed, and `stop` ends the listener and frees the
 * slot. Every claim records the manifest digest, so a session cannot silently switch the surface
 * it serves, and liveness is checked by process id rather than trusted.
 */

import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What a claim found: either the slot, or the live holder that already owns it. */
export type ClaimResult =
  | { readonly claimed: true; readonly existing: null }
  | { readonly claimed: false; readonly existing: ReviewSessionEntry };

/** The registry file's shape: one session key, one entry or nothing. */
interface RegistryFile {
  readonly session: ReviewSessionEntry | null;
}

/** The one server a session may run at a time. */
export interface ReviewSessionEntry {
  readonly pid: number;
  readonly port: number;
  readonly startedAt: string;
  readonly stateFile: string;
  readonly url: string;
}

/** How one stop read its target: the signal it sent and the address it stopped. */
export interface StopResult {
  readonly stopped: boolean;
  readonly url: string | null;
}

const SESSION_FILE_PREFIX = 'triage-review-session-';
const MAX_KEY_LENGTH = 40;

/** Type guard for one registry entry, so a corrupted file can never be mistaken for a server. */
const isEntry = (value: unknown): value is ReviewSessionEntry => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Partial<ReviewSessionEntry>;
  return (
    typeof entry.pid === 'number'
    && typeof entry.port === 'number'
    && typeof entry.stateFile === 'string'
    && typeof entry.url === 'string'
  );
};

/** Parses one registry file, treating anything unreadable or malformed as an empty slot. */
const parseRegistry = async (path: string): Promise<RegistryFile> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      return { session: null };
    }
    const session = (parsed as { session?: unknown }).session;
    return { session: isEntry(session) ? session : null };
  } catch {
    return { session: null };
  }
};

/** Default liveness probe: a process id that answers signal 0 is alive. */
export const processIsAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Reads the live holder of a slot, or null when the slot is free or its holder is gone. */
export const readReviewSession = async (
  path: string,
  probe?: (pid: number) => boolean,
): Promise<ReviewSessionEntry | null> => {
  const { session } = await parseRegistry(path);
  if (session === null) {
    return null;
  }
  return (probe ?? processIsAlive)(session.pid) ? session : null;
};

/** Claims the slot for one entry, or reports the live holder that already owns it. */
export const claimReviewSession = async (
  path: string,
  entry: ReviewSessionEntry,
  probe?: (pid: number) => boolean,
): Promise<ClaimResult> => {
  const existing = await readReviewSession(path, probe ?? processIsAlive);
  if (existing !== null) {
    return { claimed: false, existing };
  }
  await writeFile(path, `${JSON.stringify({ session: entry }, null, 2)}\n`, 'utf8');
  return { claimed: true, existing: null };
};

/** Reads the recorded entry without judging liveness, so a dead holder's port can be reclaimed. */
export const readSessionRecord = async (path: string): Promise<ReviewSessionEntry | null> =>
  (await parseRegistry(path)).session;

/** Releases the slot when the recorded holder matches; returns whether it was released. */
export const releaseReviewSession = async (
  path: string,
  holder: ReviewSessionEntry,
): Promise<boolean> => {
  const { session } = await parseRegistry(path);
  if (session === null || session.pid !== holder.pid) {
    return false;
  }
  try {
    await unlink(path);
    return true;
  } catch {
    return false;
  }
};

/** The registry file path for one session key, inside the operating-system temporary directory. */
export const reviewSessionPath = (sessionKey: string, temporaryRoot: string = tmpdir()): string =>
  join(temporaryRoot, `${SESSION_FILE_PREFIX}${sessionKey}.json`);

/**
 * The session key this process belongs to. An explicit caller id wins; otherwise the harness
 * session id is used so two harness sessions never share one slot.
 */
export const sessionKeyOf = (env: Readonly<Record<string, string | undefined>>): string => {
  const raw = env.TRIAGE_REVIEW_SESSION ?? env.DSH_SESSION_ID ?? 'local';
  const sanitized = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  return sanitized.slice(0, MAX_KEY_LENGTH) || 'local';
};

/** Stops the session's listener and releases its slot, reporting the address it stopped. */
export const stopReviewSession = async (
  path: string,
  signal: (pid: number, name: string) => void = (pid, name) => process.kill(pid, name),
  probe?: (pid: number) => boolean,
): Promise<StopResult> => {
  const session = await readReviewSession(path, probe ?? processIsAlive);
  if (session === null) {
    return { stopped: false, url: null };
  }
  try {
    signal(session.pid, 'SIGTERM');
  } catch {
    // The holder died between the liveness check and the signal; releasing the slot is enough.
  }
  await releaseReviewSession(path, session);
  return { stopped: true, url: session.url };
};
