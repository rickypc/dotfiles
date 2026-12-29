/**
 * The size and wording checker for instruction documents.
 *
 * `AGENTS.md` stays at 100 lines. Each `SKILL.md` stays at 500 lines and 4500 tokens with a
 * description of at most 1024 characters. No instruction document names a coding-assistant product;
 * `<pattern>` stands where a product name would appear. No instruction document holds personal
 * information: an email address, a phone number or a person's name in a home path; `example` or a
 * placeholder in angle brackets stands in.
 */
import matter from 'gray-matter';
import { agentsRootOf } from '../../utils/agents-root.js';
import type { CommandDeclaration } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { runMain } from '../../utils/cli/index.js';
import type { FileSystem } from '../../utils/filesystem.js';
import { nodeFileSystem, readText } from '../../utils/filesystem.js';
import { isIgnoredSkillDirectory } from '../../utils/skill-manager/scan-ignore.js';

export type Dimension = 'description' | 'lines' | 'tokens';
export interface InstructionSizeDependencies {
  readonly agentsRoot: string;
  readonly fileSystem: FileSystem;
}
export interface InstructionSizeReceipt {
  readonly checked: number;
  readonly findings: readonly string[];
}
export const AGENTS_LINES = 100;
export const DESCRIPTION_CHARACTERS = 1024;
export const HARNESS_NAMES: readonly string[] = [
  'anthropic',
  'chatgpt',
  'claude',
  'cline',
  'codex',
  'copilot',
  'cursor',
  // Longest first: the alternation is a regex, so the phrase must be tried before its prefix.
  'deepseek harness',
  'deepseek',
  'dsh',
  'gemini',
  'grok',
  'kiro',
  'omp',
  'openai',
  'opencode',
  'windsurf',
  'zcode',
];
export const SKILL_LINES = 500;
export const SKILL_TOKENS = 4500;
const harnessPattern = new RegExp(`\\b(?:${HARNESS_NAMES.join('|')})\\b`, 'iu');
/** The home-path names that stand for nobody: `example` and any placeholder in angle brackets. */
export const PLACEHOLDER_USER = 'example';
const PERSONAL_PATTERNS: readonly { readonly kind: string; readonly pattern: RegExp }[] = [
  {
    kind: 'an email address',
    pattern: /[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/u,
  },
  { kind: 'a phone number', pattern: /\b\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/u },
  {
    kind: 'a person or user name in a home path',
    pattern: new RegExp(`/(?:Users|home)/(?!${PLACEHOLDER_USER}\\b|<)[A-Za-z0-9._-]+`, 'u'),
  },
];
const LIMITS: Record<'agents' | 'reference' | 'skill', Partial<Record<Dimension, number>>> = {
  agents: { lines: AGENTS_LINES },
  reference: {},
  skill: { description: DESCRIPTION_CHARACTERS, lines: SKILL_LINES, tokens: SKILL_TOKENS },
};
/** The same token estimate the engine's document lane uses: four characters per token. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

const markdownUnder = async (
  fileSystem: FileSystem,
  directory: string,
): Promise<readonly string[]> => {
  const entries = (await fileSystem.readdir?.(directory, { withFileTypes: true })) ?? [];
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        return markdownUnder(fileSystem, path);
      }
      return entry.name.endsWith('.md') ? [path] : [];
    }),
  );
  return nested.flat().sort();
};

export const measureDocument = (text: string): Record<Dimension, number> => {
  const description = (matter(text).data as { description?: unknown }).description;
  return {
    description: typeof description === 'string' ? description.trim().length : 0,
    lines: text.replace(/\n$/u, '').split('\n').length,
    tokens: estimateTokens(text),
  };
};

const overFinding = (
  path: string,
  dimension: Dimension,
  value: number,
  limit: number,
): readonly string[] =>
  value <= limit ? [] : [`${path}: ${dimension} ${value} is over the ${limit} ceiling.`];
const personalFinding = (path: string, text: string): readonly string[] =>
  PERSONAL_PATTERNS.flatMap(({ kind, pattern }) => {
    const found = pattern.exec(text)?.[0];
    return found === undefined
      ? []
      : [
          `${path}: holds personal information, ${kind} (${found}); use ${PLACEHOLDER_USER} or a placeholder.`,
        ];
  });

export const renderReceipt = (receipt: InstructionSizeReceipt): string =>
  receipt.findings.length === 0
    ? `instruction-size: passed - ${receipt.checked} documents within their ceilings.`
    : [
        `instruction-size: failed - ${receipt.findings.length} finding(s).`,
        ...receipt.findings,
      ].join('\n');

const wordingFinding = (path: string, text: string): readonly string[] => {
  const harness = harnessPattern.exec(text)?.[0];
  return harness === undefined
    ? []
    : [`${path}: names a coding-assistant product (${harness}); use <pattern>.`];
};
/** The findings of one document against its ceilings and the wording rules. */
export const checkDocument = (
  path: string,
  text: string,
  kind: 'agents' | 'reference' | 'skill',
): readonly string[] => {
  const measured = measureDocument(text);
  const sizes = (Object.entries(LIMITS[kind]) as [Dimension, number][]).flatMap(
    ([dimension, limit]) => overFinding(path, dimension, measured[dimension], limit),
  );
  return [...sizes, ...wordingFinding(path, text), ...personalFinding(path, text)];
};
/**
 * Checks the agents guide and every markdown file under skills/ against the ceilings and the wording
 * rule. The guide is `AGENTS.md` in the agents root and, for a project agents folder, the
 * `AGENTS.override.md` that sits beside it.
 */
export const checkInstructionSize = async (
  fileSystem: FileSystem,
  agentsRoot: string,
): Promise<InstructionSizeReceipt> => {
  const guides = [
    { kind: 'agents', label: 'AGENTS.md', path: `${agentsRoot}/AGENTS.md` },
    { kind: 'agents', label: 'AGENTS.override.md', path: `${agentsRoot}/../AGENTS.override.md` },
  ] as const;
  const present = await Promise.all(
    guides.map(async (guide) => ((await fileSystem.exists(guide.path)) ? [guide] : [])),
  );
  const skillPaths = (await markdownUnder(fileSystem, `${agentsRoot}/skills`))
    .map((path) => path.slice(agentsRoot.length + 1))
    .filter((path) => !isIgnoredSkillDirectory(path.split('/')[1] ?? ''));
  const documents = [
    ...present.flat().map((guide) => ({ ...guide })),
    ...skillPaths.map((path) => ({
      kind: path.endsWith('/SKILL.md') && path.split('/').length === 3 ? 'skill' : 'reference',
      label: path,
      path: `${agentsRoot}/${path}`,
    })),
  ] as { kind: 'agents' | 'reference' | 'skill'; label: string; path: string }[];
  const findings = await Promise.all(
    documents.map(async (document) =>
      checkDocument(document.label, await readText(fileSystem, document.path), document.kind),
    ),
  );
  return { checked: documents.length, findings: findings.flat() };
};
export const createCommand = (
  dependencies: InstructionSizeDependencies = {
    agentsRoot: agentsRootOf(import.meta.dir),
    fileSystem: nodeFileSystem,
  },
): CommandDeclaration<InstructionSizeReceipt> => ({
  arity: [0, 0],
  renderText: renderReceipt,
  run: async (input) => {
    const receipt = await checkInstructionSize(
      dependencies.fileSystem,
      input.agentsRoot ?? dependencies.agentsRoot,
    );
    if (receipt.findings.length > 0) {
      throw new CliError(renderReceipt(receipt), 1, receipt);
    }
    return receipt;
  },
  script: 'scripts/validate/instruction-size.ts',
  summary:
    'Check instruction documents against the size ceilings, the harness-neutral wording rule and the personal-information rule.',
});
export const command = createCommand();
void runMain(command, import.meta.main);
