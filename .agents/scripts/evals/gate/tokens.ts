import path from 'node:path';
import type { CommandExecutor } from '../../../utils/process.js';
import { CORPUS_DIRECTORY } from '../corpus.js';
import {
  type AtomMap,
  normalizeText,
  parseAtomMap,
  sha256Hex,
  sourceUnits,
} from '../engine/atom/index.js';
import { DOCUMENT_TOKEN_LIMIT } from '../engine/budgets.js';
import { isGlobalAgentsRoot, setPathFor } from './paths.js';
import { atomMapPathOf } from './policy.js';

interface Collected {
  readonly afterTexts: ReadonlyMap<string, string>;
  readonly beforeMaps: ReadonlyMap<string, AtomMap>;
  readonly beforeTexts: ReadonlyMap<string, string>;
}

export interface HeadDeps {
  readonly agentsRoot: string;
  readonly executor: CommandExecutor;
  readonly readText: (file: string) => Promise<string | undefined>;
}

export interface PackageDeps extends TokenDeps {
  readonly executor: CommandExecutor;
  readonly listDocuments: () => Promise<readonly string[]>;
  readonly write: (message: string) => void;
}

export interface PackageRow {
  readonly after: number;
  readonly before: number | undefined;
  readonly document: string;
}

export type Ratchet = { readonly documents: Readonly<Record<string, number>> } | string;

export type TokenCounter = (text: string) => number;

export type TokenCounterResult = TokenCounter | string;

export interface TokenDeps {
  readonly agentsRoot: string;
  readonly readText: (file: string) => Promise<string | undefined>;
  readonly tokenCounter?: () => Promise<TokenCounterResult>;
}

export interface TokenizerLibrary {
  readonly Tokenizer: new (
    tokenizer: object,
    config: object,
  ) => { readonly encode: (text: string) => { readonly ids: readonly number[] } };
}

export interface TokenizerLoader {
  readonly cacheRoot: string;
  readonly importLibrary: () => Promise<TokenizerLibrary>;
  readonly readText: (file: string) => Promise<string | undefined>;
  readonly revision: string;
}

export const TOKEN_CHECK = 'token-budget';
export const RATCHET_FILE = path.join(CORPUS_DIRECTORY, 'token-ratchet.json');
export const TOKENIZER_REPO = 'models--google--gemma-4-E2B-it-qat-mobile-transformers';

export const budgetProblems = (
  document: string,
  tokens: number,
  ratchet: Readonly<Record<string, number>>,
): readonly string[] => {
  const allowed = ratchet[document];
  if (tokens <= DOCUMENT_TOKEN_LIMIT) {
    return allowed === undefined
      ? []
      : [
          `${document} is ${tokens} Gemma tokens, within the ${DOCUMENT_TOKEN_LIMIT} limit; remove its ratchet entry (${allowed}) from ${RATCHET_FILE}.`,
        ];
  }
  if (allowed === undefined) {
    return [
      `${document} is ${tokens} Gemma tokens; the limit is ${DOCUMENT_TOKEN_LIMIT} and ${RATCHET_FILE} has no entry for it.`,
    ];
  }
  return tokens > allowed
    ? [
        `${document} is ${tokens} Gemma tokens, above its ratchet of ${allowed}; an over-limit document may only shrink.`,
      ]
    : [];
};

const gitShow = async (
  executor: CommandExecutor,
  cwd: string,
  relative: string,
): Promise<string | undefined> => {
  const result = await executor({ args: ['show', `HEAD:./${relative}`], command: 'git', cwd });
  return result.code === 0 ? result.stdout : undefined;
};

const atomMapOf = async (document: string, deps: HeadDeps): Promise<AtomMap | undefined> => {
  const setPath = setPathFor(document, isGlobalAgentsRoot(deps.agentsRoot));
  const text = await gitShow(deps.executor, deps.agentsRoot, atomMapPathOf(setPath));
  return text === undefined ? undefined : parseAtomMap(text);
};

const collectTexts = async (documents: readonly string[], deps: HeadDeps): Promise<Collected> => {
  const afterTexts = new Map<string, string>();
  const beforeTexts = new Map<string, string>();
  const beforeMaps = new Map<string, AtomMap>();
  for (const document of documents) {
    afterTexts.set(document, (await deps.readText(path.join(deps.agentsRoot, document))) ?? '');
    const before = await gitShow(deps.executor, deps.agentsRoot, document);
    const map = before === undefined ? undefined : await atomMapOf(document, deps);
    if (before !== undefined) {
      beforeTexts.set(document, before);
    }
    if (map !== undefined) {
      beforeMaps.set(document, map);
    }
  }
  return { afterTexts, beforeMaps, beforeTexts };
};

export const growthProblems = (rows: readonly PackageRow[]): readonly string[] => {
  const added = rows
    .filter((row) => row.before === undefined)
    .map(
      (row) =>
        `${row.document} has no HEAD version; its ${row.after} Gemma tokens count as growth.`,
    );
  const before = rows.reduce((sum, row) => sum + (row.before ?? 0), 0);
  const after = rows.reduce((sum, row) => sum + row.after, 0);
  return after > before
    ? [
        ...added,
        `The package grows by ${after - before} Gemma tokens (${before} before, ${after} after); an edit must not add tokens.`,
      ]
    : added;
};

const hasTrigger = (source: string, destination: string, text: string): boolean => {
  const relative = path.relative(path.dirname(source), destination);
  return text
    .split('\n')
    .some(
      (line) => /\bwhen\b/iu.test(line) && (line.includes(relative) || line.includes(destination)),
    );
};

const atomProblem = (
  document: string,
  atom: AtomMap['atoms'][number],
  found: readonly string[] | undefined,
  context: { readonly preview: string; readonly source: string },
): readonly string[] => {
  if (found === undefined) {
    return [`${document} lost atom ${atom.id}: ${context.preview}`];
  }
  if (found.includes(document)) {
    return [];
  }
  const [destination] = found as [string, ...string[]];
  return hasTrigger(document, destination, context.source)
    ? []
    : [
        `${document} relocated atom ${atom.id} to ${destination} without a read-when trigger line: ${context.preview}`,
      ];
};

const linkedDocuments = (document: string, text: string): readonly string[] =>
  [...text.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/gu)]
    .map((match) => match[1] ?? '')
    .filter((target) => !/^[a-z]+:/u.test(target))
    .map((target) => path.join(path.dirname(document), target));

const linkedReferences = async (
  afterTexts: ReadonlyMap<string, string>,
  deps: HeadDeps,
): Promise<ReadonlyMap<string, string>> => {
  const linked = new Map<string, string>();
  for (const [document, text] of afterTexts) {
    for (const target of linkedDocuments(document, text)) {
      const body = afterTexts.has(target)
        ? undefined
        : await deps.readText(path.join(deps.agentsRoot, target));
      if (body !== undefined) {
        linked.set(target, body);
      }
    }
  }
  return linked;
};

export const loadTokenCounter = async (loader: TokenizerLoader): Promise<TokenCounterResult> => {
  const directory = path.join(loader.cacheRoot, TOKENIZER_REPO, 'snapshots', loader.revision);
  const [tokenizerText, configText] = await Promise.all([
    loader.readText(path.join(directory, 'tokenizer.json')),
    loader.readText(path.join(directory, 'tokenizer_config.json')),
  ]);
  if (tokenizerText === undefined || configText === undefined) {
    return `The Gemma tokenizer files are missing under ${directory}; run the objective reader once so it downloads the pinned revision.`;
  }
  const { Tokenizer } = await loader.importLibrary();
  const tokenizer = new Tokenizer(
    JSON.parse(tokenizerText) as object,
    JSON.parse(configText) as object,
  );
  return (text) => tokenizer.encode(text).ids.length;
};

export const mergeChecks = (
  checks: readonly (readonly [string, readonly string[]])[],
  extra: readonly (readonly [string, readonly string[]])[],
): readonly (readonly [string, readonly string[]])[] => {
  const names = new Set(checks.map(([name]) => name));
  return [
    ...checks.map(
      ([name, problems]) =>
        [
          name,
          [...problems, ...extra.filter(([other]) => other === name).flatMap(([, more]) => more)],
        ] as const,
    ),
    ...extra.filter(([name]) => !names.has(name)),
  ];
};

const packageDocuments = async (
  args: readonly string[],
  deps: PackageDeps,
): Promise<readonly string[]> => {
  if (args.length > 0) {
    return args;
  }
  const result = await deps.executor({
    args: ['diff', '--name-only', '--relative', 'HEAD', '--', '.'],
    command: 'git',
    cwd: deps.agentsRoot,
  });
  const known = new Set(await deps.listDocuments());
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => known.has(line));
};

export const parseRatchet = (text: string | undefined): Ratchet => {
  if (text === undefined) {
    return { documents: {} };
  }
  try {
    const parsed = JSON.parse(text) as { documents?: Record<string, unknown> };
    const entries = Object.entries(parsed.documents ?? {});
    if (!entries.every(([, value]) => Number.isInteger(value) && (value as number) > 0)) {
      return `${RATCHET_FILE} must map each document to a positive integer token count.`;
    }
    return { documents: Object.fromEntries(entries) as Record<string, number> };
  } catch {
    return `${RATCHET_FILE} is not valid JSON.`;
  }
};

export const tokenChecks = async (
  documents: readonly string[],
  deps: TokenDeps,
): Promise<readonly (readonly [string, readonly string[]])[]> => {
  if (deps.tokenCounter === undefined) {
    return [];
  }
  const counter = await deps.tokenCounter();
  if (typeof counter === 'string') {
    return [[TOKEN_CHECK, [counter]]];
  }
  const ratchet = parseRatchet(await deps.readText(path.join(deps.agentsRoot, RATCHET_FILE)));
  if (typeof ratchet === 'string') {
    return [[TOKEN_CHECK, [ratchet]]];
  }
  const checks = await Promise.all(
    documents.map(async (document) => {
      const text = (await deps.readText(path.join(deps.agentsRoot, document))) ?? '';
      return [document, budgetProblems(document, counter(text), ratchet.documents)] as const;
    }),
  );
  return checks.filter(([, problems]) => problems.length > 0);
};

const unitHashes = (text: string): ReadonlyMap<string, string> =>
  new Map(
    sourceUnits(text).map((unit) => [sha256Hex(normalizeText(unit.text)), unit.text] as const),
  );

export const lostAtomProblems = (input: {
  readonly after: ReadonlyMap<string, string>;
  readonly beforeMaps: ReadonlyMap<string, AtomMap>;
  readonly beforeTexts: ReadonlyMap<string, string>;
  readonly linked: ReadonlyMap<string, string>;
}): readonly string[] => {
  const homes = new Map<string, string[]>();
  for (const [document, text] of [...input.after, ...input.linked]) {
    for (const hash of unitHashes(text).keys()) {
      homes.set(hash, [...(homes.get(hash) ?? []), document]);
    }
  }
  return [...input.beforeMaps].flatMap(([document, map]) => {
    const previews = unitHashes(input.beforeTexts.get(document) ?? '');
    const source = input.after.get(document) ?? '';
    return map.atoms
      .filter((atom) => atom.status === 'active')
      .flatMap((atom) =>
        atomProblem(document, atom, homes.get(atom.textSha256), {
          preview: (previews.get(atom.textSha256) ?? atom.id).slice(0, 80),
          source,
        }),
      );
  });
};

/**
 * The reasons a text-only rewrite of one document cannot reuse its prior measurement: the document
 * has no HEAD atom map to prove nothing was lost against, it lost or relocated an atom, it adds
 * Gemma tokens relative to HEAD, or no token counter can prove it does not.
 */
export const guardOnlyProblems = async (
  document: string,
  deps: HeadDeps & Pick<TokenDeps, 'tokenCounter'>,
): Promise<readonly string[]> => {
  const { afterTexts, beforeMaps, beforeTexts } = await collectTexts([document], deps);
  if (!beforeMaps.has(document)) {
    return [
      `${document} has no atom map at HEAD, so a guard-only receipt cannot prove no atom was lost.`,
    ];
  }
  const lost = lostAtomProblems({
    after: afterTexts,
    beforeMaps,
    beforeTexts,
    linked: await linkedReferences(afterTexts, deps),
  });
  const counter = deps.tokenCounter === undefined ? undefined : await deps.tokenCounter();
  if (counter === undefined || typeof counter === 'string') {
    return [
      ...lost,
      `${document} cannot be checked for token growth: ${counter ?? 'no token counter is configured.'}`,
    ];
  }
  return [
    ...lost,
    ...growthProblems([
      {
        after: counter(afterTexts.get(document) ?? ''),
        before: counter(beforeTexts.get(document) ?? ''),
        document,
      },
    ]),
  ];
};

export const packageCheck = async (args: readonly string[], deps: PackageDeps): Promise<number> => {
  const counter = deps.tokenCounter === undefined ? undefined : await deps.tokenCounter();
  if (counter === undefined || typeof counter === 'string') {
    deps.write(`instruction-gate package-check: ${counter ?? 'no token counter is configured'}\n`);
    return 1;
  }
  const documents = await packageDocuments(args, deps);
  const { afterTexts, beforeMaps, beforeTexts } = await collectTexts(documents, deps);
  const rows = documents.map((document) => ({
    after: counter(afterTexts.get(document) ?? ''),
    before: beforeTexts.has(document) ? counter(beforeTexts.get(document) ?? '') : undefined,
    document,
  }));
  const problems = [
    ...growthProblems(rows),
    ...lostAtomProblems({
      after: afterTexts,
      beforeMaps,
      beforeTexts,
      linked: await linkedReferences(afterTexts, deps),
    }),
  ];
  deps.write(`${JSON.stringify({ documents: rows, problems }, null, 2)}\n`);
  return problems.length === 0 ? 0 : 1;
};
