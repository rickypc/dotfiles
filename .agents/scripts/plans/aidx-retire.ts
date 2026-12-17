import { dirname, join } from 'node:path';
import type { FileSystem } from '../../utils/filesystem.js';
import { readText } from '../../utils/filesystem.js';

export interface RetireDependencies {
  readonly fileSystem: FileSystem;
  readonly moveToTrash: (path: string) => Promise<string>;
  readonly temporaryRoot: string;
}
export interface RetireTarget {
  readonly paths: readonly string[];
  readonly planPath: string;
  readonly title: string;
}
export const SUMMARY_LIMIT = 80;
// Folders the runtime scripts create under the temporary directory while a plan runs.
const TEMPORARY_NAMES: readonly string[] = ['agents-measure', 'knowledge-base-binary', 'md-guard'];
const TEMPORARY_PREFIX = 'knowledge-base-spill-';
const LEDGER_FILE = /^RUN-STATE-.+\.md$/u;
const TITLE = /^title:\s*(.+)$/mu;
const TRAILING = /[\s,:;-]+$/u;

/** One plain line of at most 80 characters that says what the change is about. */
export const changeSummary = (title: string): string => {
  const line = title
    .replace(/^["']|["']$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (line.length <= SUMMARY_LIMIT) {
    return line;
  }
  const cut = line.slice(0, SUMMARY_LIMIT + 1);
  const space = cut.lastIndexOf(' ');
  return cut.slice(0, space > 0 ? space : SUMMARY_LIMIT).replace(TRAILING, '');
};

const ledgerFolders = async (
  fileSystem: FileSystem,
  planPath: string,
): Promise<readonly string[]> => {
  const scope = dirname(planPath);
  const entries = (await fileSystem.readdir?.(scope, { withFileTypes: true })) ?? [];
  const found: string[] = [];
  for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
    const folder = join(scope, entry.name);
    const files = (await fileSystem.readdir?.(folder, { withFileTypes: true })) ?? [];
    for (const file of files.filter((candidate) => LEDGER_FILE.test(candidate.name))) {
      if ((await readText(fileSystem, join(folder, file.name))).includes(planPath)) {
        found.push(folder);
        break;
      }
    }
  }
  return found;
};

export const planTitle = (plan: string): string => TITLE.exec(plan)?.[1]?.trim() ?? '';

/** The fenced one-line change summary the closing steps end with. */
export const summaryBlock = (title: string): readonly string[] => [
  `change summary (one line, at most ${SUMMARY_LIMIT} characters; rewrite it if the title was cut):`,
  '```text',
  changeSummary(title),
  '```',
];

/** Moves every target to the trash and prints one receipt per path and the change summary. */
export const retire = async (deps: RetireDependencies, target: RetireTarget): Promise<string> => {
  const receipts: string[] = [];
  for (const path of target.paths) {
    receipts.push(`retired ${path} -> ${await deps.moveToTrash(path)}`);
  }
  return [...receipts, ...summaryBlock(target.title)].join('\n');
};

const temporaryPaths = async (
  fileSystem: FileSystem,
  temporaryRoot: string,
): Promise<readonly string[]> => {
  const entries = (await fileSystem.readdir?.(temporaryRoot, { withFileTypes: true })) ?? [];
  return entries
    .filter(
      (entry) => TEMPORARY_NAMES.includes(entry.name) || entry.name.startsWith(TEMPORARY_PREFIX),
    )
    .map((entry) => join(temporaryRoot, entry.name));
};

/** Everything one finished plan leaves behind: sidecars, its ledger folder and runtime temp folders. */
export const retireTargets = async (
  deps: RetireDependencies,
  planPath: string,
  sidecars: readonly string[],
  title: string,
): Promise<RetireTarget> => {
  const existing = await Promise.all(
    [...sidecars, ...(await ledgerFolders(deps.fileSystem, planPath))].map(async (path) =>
      (await deps.fileSystem.exists(path)) ? [path] : [],
    ),
  );
  return {
    paths: [
      planPath,
      ...existing.flat(),
      ...(await temporaryPaths(deps.fileSystem, deps.temporaryRoot)),
    ],
    planPath,
    title,
  };
};
