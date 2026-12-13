import { join, resolve } from 'node:path';

export interface LedgerLocation {
  readonly exists: boolean;
  readonly kind: 'durable' | 'volatile';
  readonly path: string;
}

export interface LedgerParse {
  readonly locations: readonly LedgerLocation[];
  readonly recipe: LedgerRecipe;
}

export interface LedgerRecipe {
  readonly commands: readonly string[];
  readonly verified: boolean;
}

export const artifactPathFor = (payloadPath: string): string =>
  payloadPath.replace(/\.payload\.txt$/u, '');

export const ledgerFileNameFor = (taskSlug: string): string => `RUN-STATE-${taskSlug}.md`;

export const payloadPathFor = (artifactPath: string): string => `${artifactPath}.payload.txt`;

/** The purge-safe root that holds every session ledger for one workspace. */
export const plansRootFor = (agentsRoot: string): string => join(resolve(agentsRoot), 'plans');

export const taskFolderFor = (
  agentsRoot: string,
  workspaceSlug: string,
  taskSlug: string,
): string => join(plansRootFor(agentsRoot), workspaceSlug, taskSlug);

export const ledgerPathFor = (
  agentsRoot: string,
  workspaceSlug: string,
  taskSlug: string,
): string => join(taskFolderFor(agentsRoot, workspaceSlug, taskSlug), ledgerFileNameFor(taskSlug));

export const taskSlugProblem = (taskSlug: string): string | undefined =>
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(taskSlug)
    ? undefined
    : 'the task slug must be lowercase letters, digits, and hyphens';

/** One safe path segment derived from a workspace directory, never invented. */
export const workspaceSlugFor = (workspace: string): string =>
  workspace
    .replace(/^\/+/u, '')
    .replaceAll('/', '-')
    .replaceAll(/[^A-Za-z0-9._-]/gu, '-')
    .replaceAll(/^-+|-+$/gu, '') || 'workspace';

/** The five ordered sections of the mandatory resume header. */
export const RESUME_SECTIONS: readonly string[] = [
  'Where everything lives',
  'Recovery recipe',
  'Contracts that must never break',
  'Closed questions - do not re-litigate',
  'Open questions',
];

const locationMarker = '<!-- task-log:locations';
const recoveryMarker = '<!-- task-log:recovery';
const lessonsMarker = '<!-- task-log:lessons';
const handoffMarker = '<!-- task-log:handoff';

/** Reads one `<!-- task-log:<name>` ... `-->` block out of a ledger. */
export const markerBlockOf = (ledger: string, marker: string): readonly string[] => {
  const start = ledger.indexOf(marker);
  if (start < 0) {
    return [];
  }
  const end = ledger.indexOf('-->', start);
  if (end < 0) {
    return [];
  }
  return ledger
    .slice(start + marker.length, end)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};

export const handoffSlotsOf = (ledger: string): Readonly<Record<string, string>> => {
  const slots: Record<string, string> = {};
  for (const line of markerBlockOf(ledger, handoffMarker)) {
    const separator = line.indexOf('|');
    if (separator > 0) {
      slots[line.slice(0, separator)] = line.slice(separator + 1);
    }
  }
  return slots;
};

export const lessonsOf = (ledger: string): readonly string[] =>
  markerBlockOf(ledger, lessonsMarker);

const locationEntriesOf = (ledger: string, exists: (path: string) => Promise<boolean>) =>
  Promise.all(
    markerBlockOf(ledger, locationMarker).map(async (line) => {
      const separator = line.indexOf('|');
      const kind = separator < 0 ? 'durable' : line.slice(0, separator);
      const path = separator < 0 ? line : line.slice(separator + 1);
      return {
        exists: await exists(path),
        kind: kind === 'volatile' ? ('volatile' as const) : ('durable' as const),
        path,
      };
    }),
  );

const recipeOf = (ledger: string): LedgerRecipe => {
  const lines = markerBlockOf(ledger, recoveryMarker);
  const verified = lines[0]?.startsWith('verified|yes') ?? false;
  return {
    commands: lines.filter((line) => !line.startsWith('verified|')),
    verified,
  };
};

export const parseLedger = async (
  ledger: string,
  exists: (path: string) => Promise<boolean>,
): Promise<LedgerParse> => ({
  locations: await locationEntriesOf(ledger, exists),
  recipe: recipeOf(ledger),
});

export const scaffoldLedger = (input: {
  readonly ledgerPath: string;
  readonly taskSlug: string;
  readonly workspaceSlug: string;
}): string => `# SESSION RESUME - read this first

Workspace: ${input.workspaceSlug} - task: ${input.taskSlug}

## 1. ${RESUME_SECTIONS[0]}

<!-- task-log:locations
durable|${input.ledgerPath}
-->

## 2. ${RESUME_SECTIONS[1]}

<!-- task-log:recovery
verified|no
-->

## 3. ${RESUME_SECTIONS[2]}

- <the contract that must survive a rule change, one per line>

## 4. ${RESUME_SECTIONS[3]}

- <disproven hypothesis> - <the evidence that closed it>

## 5. ${RESUME_SECTIONS[4]}

- <the open question and what it blocks>

---

# RUN STATE - ${input.taskSlug}

## Findings

## Measurements

## Decisions

## Distilled lessons

<!-- task-log:lessons
-->

## Tangent handoff slots

<!-- task-log:handoff
goal|
placement|
skills|
done|
-->

## Owner annotations (verbatim)

`;
