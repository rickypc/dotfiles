import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import matter from 'gray-matter';
import { corpusPathFor } from '../../scripts/evals/corpus.js';
import {
  type EvaluationRubric,
  parseEvaluationCasesJsonl,
  validateEvaluationRubric,
} from '../../scripts/evals/engine/evaluation-cases.js';
import {
  casesFor,
  evaluateMatrix,
  type MatrixCase,
  type MatrixEvidence,
  matrixFingerprintFor,
  validateMatrix,
} from '../../scripts/evals/engine/matrix.js';
import type { EvidenceReceipt } from '../../scripts/evals/engine/receipt.js';
import {
  createReceipt,
  failedCheckNames,
  receiptPasses,
} from '../../scripts/evals/engine/receipt.js';
import { sha256Hex } from '../../scripts/evals/engine/seal.js';
import { readOptional } from '../../scripts/evals/engine/shared.js';
import {
  loadTriggerQuerySet,
  querySetBalanceProblems,
} from '../../scripts/evals/engine/train/index.js';
import { isMatrixVerifierId, runIndependentVerifier } from '../../scripts/evals/engine/verifier.js';
import { errorMessage } from '../cli/errors.js';
import type { FileSystem } from '../filesystem.js';
import {
  agentsRootFor,
  isWithin,
  markdownFilesUnder,
  type SkillEvaluationPaths,
  skillEvaluationPathsFor,
  skillNameFor,
} from './evaluation-paths.js';
import { keptSkillDirectoryNames } from './scan-ignore.js';

export type { SkillEvaluationPaths };
export { skillEvaluationPathsFor };

export interface SkillProseReviewFinding {
  readonly kind: 'missing-local-link' | 'out-of-scope-local-link';
  readonly sourcePath: string;
  readonly targetPath: string;
}

export interface SkillProseReviewReceipt {
  readonly checkedLocalLinkTargets: number;
  readonly findings: readonly SkillProseReviewFinding[];
  readonly ignoredPaths: readonly string[];
  readonly prosePaths: readonly string[];
  readonly reviewedRoots: readonly string[];
}

export interface SkillRubricContract {
  readonly minimumPassRate: number;
  readonly requiredCaseFields: readonly string[];
  readonly requiredVisibility: readonly string[];
  readonly schemaVersion: number;
  readonly verifierIds: readonly string[];
}

export interface SkillSuiteValidationReceipt {
  readonly matrixCount: number;
  readonly prose: SkillProseReviewReceipt;
  readonly skillCount: number;
  readonly status: 'valid';
}

export interface SkillValidationReceipt {
  readonly description: string;
  readonly name: string;
  readonly path: string;
  readonly status: 'valid';
}

export const MAX_SKILL_DESCRIPTION_LENGTH = 1024;

export const evaluateSkillMatrix = (
  cases: readonly MatrixCase[],
  evidence: MatrixEvidence,
  sourceFingerprint: string,
  phase: 'baseline_recorded' | 'candidate_checked' | 'challenge_checked',
): EvidenceReceipt => {
  const visibility = phase === 'challenge_checked' ? 'challenge' : 'candidate';
  const selectedCases = casesFor(cases, visibility);
  return createReceipt({
    checks: [
      ...evaluateMatrix(selectedCases, evidence),
      ...selectedCases.map((matrixCase) => runIndependentVerifier(matrixCase, evidence)),
    ],
    matrixFingerprint: matrixFingerprintFor(cases),
    sourceFingerprint,
    state: phase,
  });
};

const isExternalTarget = (target: string): boolean => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target);

const expectedRubricFields = new Set([
  'assertions',
  'failureMode',
  'id',
  'independentVerifier',
  'repairBoundary',
  'scenario',
  'visibility',
]);

export const parseSkillRubric = (content: string): SkillRubricContract => {
  const parsed = matter(content);
  const data = parsed.data as Record<string, unknown>;
  const requiredCaseFields = data.requiredCaseFields;
  const requiredVisibility = data.requiredVisibility;
  const verifierIds = data.verifierIds;
  if (
    data.schemaVersion !== 1
    || typeof data.minimumPassRate !== 'number'
    || data.minimumPassRate !== 1
    || !Array.isArray(requiredCaseFields)
    || !requiredCaseFields.every((value) => typeof value === 'string')
    || !Array.isArray(requiredVisibility)
    || !requiredVisibility.every((value) => typeof value === 'string')
    || !Array.isArray(verifierIds)
    || !verifierIds.every((value) => typeof value === 'string' && isMatrixVerifierId(value))
    || !parsed.content.trim()
  ) {
    throw new Error(
      'Evaluation rubric requires schemaVersion 1, minimumPassRate 1, executable verifier IDs, and prose.',
    );
  }
  const fields = requiredCaseFields as string[];
  if (
    fields.length !== expectedRubricFields.size
    || fields.some((field) => !expectedRubricFields.has(field))
    || !requiredVisibility.includes('candidate')
    || !requiredVisibility.includes('challenge')
  ) {
    throw new Error(
      'Evaluation rubric must require every matrix field and both visibility values.',
    );
  }
  return {
    minimumPassRate: data.minimumPassRate,
    requiredCaseFields: fields,
    requiredVisibility: requiredVisibility as string[],
    schemaVersion: data.schemaVersion,
    verifierIds: verifierIds as string[],
  };
};

const validateRubricForMatrix = (
  rubric: Pick<SkillRubricContract, 'verifierIds'> | Pick<EvaluationRubric, 'verifierIds'>,
  matrix: readonly MatrixCase[],
): void => {
  if (!matrix.every((matrixCase) => rubric.verifierIds.includes(matrixCase.independentVerifier))) {
    throw new Error('Evaluation rubric does not authorize every matrix verifier.');
  }
};

export const validateSkill = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  skillPath: string,
): Promise<SkillValidationReceipt> => {
  if (!skillPath.startsWith('/')) {
    throw new Error('Skill path must be absolute.');
  }
  const path = resolve(skillPath);
  const name = skillNameFor(path);
  let parsed: ReturnType<typeof matter>;
  try {
    parsed = matter(await fileSystem.readFile(join(path, 'SKILL.md'), 'utf8'));
  } catch {
    throw new Error(`Skill SKILL.md frontmatter is invalid: ${join(path, 'SKILL.md')}`);
  }
  if (
    typeof parsed.data.name !== 'string'
    || parsed.data.name !== name
    || typeof parsed.data.description !== 'string'
    || !parsed.data.description.trim()
    || parsed.data.description.length > MAX_SKILL_DESCRIPTION_LENGTH
    || !parsed.content.trim()
  ) {
    throw new Error(
      `Skill SKILL.md must contain valid name, a description of at most ${MAX_SKILL_DESCRIPTION_LENGTH} characters, and instructions: ${join(path, 'SKILL.md')}`,
    );
  }
  return {
    description: parsed.data.description,
    name,
    path,
    status: 'valid',
  };
};

const proseExtensions = new Set(['.md', '.txt', '.yaml', '.yml']);

const isProsePath = (path: string): boolean => proseExtensions.has(extname(path));

export const localMarkdownLinkTargets = (source: string): readonly string[] => {
  const prose = source.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '');
  const targets: string[] = [];
  for (const match of prose.matchAll(/!?\[[^\]]*\]\((?:<([^>]+)>|([^\s)]+))(?:\s+[^)]*)?\)/g)) {
    targets.push(match[1] ?? match[2] ?? '');
  }
  for (const match of prose.matchAll(/^\s*\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/gm)) {
    targets.push(match[1] ?? match[2] ?? '');
  }
  return targets.filter(Boolean);
};

export const parseMatrixJsonl = (content: string): MatrixCase[] => {
  const lines = content.split('\n').filter((line) => line.trim());
  const cases = lines.map((line, index) => {
    try {
      return JSON.parse(line) as MatrixCase;
    } catch {
      throw new Error(`Matrix line ${index + 1} is not valid JSON.`);
    }
  });
  validateMatrix(cases);
  return cases;
};

const patternMatches = (pattern: string, candidate: string): boolean => {
  const directoryPattern = pattern.endsWith('/');
  const core = directoryPattern ? pattern.slice(0, -1) : pattern;
  const escaped = core
    .replace(/[|\\{}()[\]^$+?.]/g, '\\$&')
    .replaceAll('**', '<<<double-star>>>')
    .replaceAll('*', '[^/]*')
    .replaceAll('<<<double-star>>>', '.*');
  return new RegExp(`^${escaped}${directoryPattern ? '(?:/.*)?' : '$'}`).test(candidate);
};

export const ignoredByAgentsGitignore = (
  agentsRoot: string,
  path: string,
  gitignore: string,
): boolean => {
  const candidate = relative(agentsRoot, path).replaceAll('\\', '/');
  let ignored = false;
  for (const rawLine of gitignore.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const negated = line.startsWith('!');
    const pattern = (negated ? line.slice(1) : line).replace(/^\//, '');
    if (pattern && patternMatches(pattern, candidate)) {
      ignored = !negated;
    }
  }
  return ignored;
};

const validateTriggerQueries = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  skillPath: string,
  triggerQueriesPath: string,
): Promise<void> => {
  const querySet = await loadTriggerQuerySet(fileSystem, triggerQueriesPath);
  const problems = [
    ...(querySet.skillName === basename(resolve(skillPath))
      ? []
      : [`skill_name ${querySet.skillName} does not match the skill directory.`]),
    ...querySetBalanceProblems(querySet),
  ];
  if (problems.length > 0) {
    throw new Error(`Trigger query set is invalid: ${problems.join(' ')}`);
  }
};

const instructionDocumentPattern = /^(?:AGENTS|CLAUDE|GEMINI)(?:\.[^./]+)*\.md$/iu;

const evaluationMatrixFor = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  evaluationPaths: SkillEvaluationPaths,
  matrixPath: string,
): Promise<MatrixCase[]> => {
  const matrixText = await fileSystem.readFile(matrixPath, 'utf8');
  if (!evaluationPaths.central) {
    return parseMatrixJsonl(matrixText);
  }
  if (matrixText.trim() === '') {
    return [];
  }
  return parseEvaluationCasesJsonl(matrixText)
    .filter((evaluationCase) => evaluationCase.kind === 'contract')
    .map((evaluationCase) => ({
      assertions: evaluationCase.assertions,
      failureMode: evaluationCase.failureMode,
      id: evaluationCase.id,
      independentVerifier: evaluationCase.independentVerifier,
      repairBoundary: evaluationCase.repairBoundary,
      scenario: evaluationCase.scenario,
      visibility: evaluationCase.visibility,
    }));
};

const instructionDocumentsIn = async (
  fileSystem: Pick<FileSystem, 'readdir'>,
  directory: string,
): Promise<readonly string[]> => {
  const entries = (await fileSystem.readdir?.(directory, { withFileTypes: true })) ?? [];
  return entries
    .filter((entry) => !entry.isDirectory() && instructionDocumentPattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
};

// Rules relocated to a linked reference still satisfy the skill's contract cases.
/**
 * The local Markdown link targets of one source, as absolute paths that exist, in first-seen
 * order. The single owner of the linked-evidence rule: the engine's text search, the instruction
 * lanes, and the `scripts/evals` compile step all derive evidence through this one function.
 */
export const linkedEvidencePaths = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  skillPath: string,
  sourceText: string,
): Promise<readonly string[]> => {
  const targets = localMarkdownLinkTargets(sourceText)
    .map((target) => target.split('#')[0] ?? '')
    .filter((target) => target.endsWith('.md') && !/^[a-z]+:/u.test(target));
  const paths = [...new Set(targets)].map((target) => join(skillPath, target));
  const texts = await Promise.all(
    paths.map(async (path) =>
      (await readOptional(fileSystem, path)) === undefined ? undefined : path,
    ),
  );
  return texts.filter((path): path is string => path !== undefined);
};

const linkedEvidenceText = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  skillPath: string,
  sourceText: string,
): Promise<string> => {
  const paths = await linkedEvidencePaths(fileSystem, skillPath, sourceText);
  const texts = await Promise.all(paths.map((path) => readOptional(fileSystem, path)));
  return texts.filter((text) => text !== undefined).join('\n');
};

// A project-local runtime lives in `<project-root>/.agents`; its project-root instruction files
// need sets too. The machine-wide runtime in the home directory has no project root.
const projectRootFor = (agentsRoot: string): string | undefined => {
  const projectRoot = dirname(resolve(agentsRoot));
  return basename(agentsRoot) === '.agents' && projectRoot !== homedir() ? projectRoot : undefined;
};

const validateComprehensionSet = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  setPath: string,
  expected: { readonly subject: string; readonly target: string },
): Promise<void> => {
  const set = await loadTriggerQuerySet(fileSystem, setPath);
  const problems = [
    ...(set.kind === 'comprehension' ? [] : ['kind must be comprehension.']),
    ...(set.target === expected.target ? [] : [`target must be ${expected.target}.`]),
    ...(set.skillName === expected.subject ? [] : [`skill_name must be ${expected.subject}.`]),
    ...querySetBalanceProblems(set),
  ];
  if (problems.length > 0) {
    throw new Error(`Comprehension set is invalid: ${setPath}: ${problems.join(' ')}`);
  }
};

const validateEvaluationMatrix = (
  rubric: Parameters<typeof validateRubricForMatrix>[0],
  matrix: Parameters<typeof validateRubricForMatrix>[1],
  matrixPath: string,
  sourceText: string,
  linkedText: string,
  sourceFingerprint: string,
): { readonly candidateCount: number; readonly challengeCount: number } => {
  validateRubricForMatrix(rubric, matrix);
  const candidateCount = matrix.filter(({ visibility }) => visibility === 'candidate').length;
  const challengeCount = matrix.filter(({ visibility }) => visibility === 'challenge').length;
  const phases = [
    { count: candidateCount, label: 'candidate', phase: 'candidate_checked' as const },
    { count: challengeCount, label: 'challenge', phase: 'challenge_checked' as const },
  ].filter(({ count }) => count > 0);
  for (const { label, phase } of phases) {
    const receipt = evaluateSkillMatrix(
      matrix,
      { delegatedChecks: {}, linkedText, ownedFiles: new Set(), text: sourceText },
      sourceFingerprint,
      phase,
    );
    if (!receiptPasses(receipt)) {
      throw new Error(
        `${matrixPath} ${label} evaluation failed: ${failedCheckNames(receipt).join(', ')}`,
      );
    }
  }
  return { candidateCount, challengeCount };
};

export const validateInstructionSets = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  agentsRoot: string,
): Promise<number> => {
  const rootDocuments = await instructionDocumentsIn(fileSystem, agentsRoot);
  const projectRoot = projectRootFor(agentsRoot);
  const projectDocuments = projectRoot
    ? (await instructionDocumentsIn(fileSystem, projectRoot)).filter(
        (document) => !rootDocuments.includes(document),
      )
    : [];
  const targets = [
    ...rootDocuments.map((document) => ({ document, prefix: '../../' })),
    ...projectDocuments.map((document) => ({ document, prefix: '../../../' })),
  ];
  for (const { document, prefix } of targets) {
    const key = document.replace(/\.md$/iu, '');
    await validateComprehensionSet(
      fileSystem,
      corpusPathFor(agentsRoot, 'comprehension', `${key}.json`),
      {
        subject: `instructions--${key.toLowerCase()}`,
        target: `${prefix}${document}`,
      },
    );
  }
  return targets.length;
};

const validateSkillComprehension = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  skillPath: string,
  evaluationPaths: SkillEvaluationPaths,
): Promise<void> => {
  const name = basename(resolve(skillPath));
  if (evaluationPaths.central) {
    for (const set of evaluationPaths.comprehensionSets) {
      const expectedTarget = relative(dirname(set.setPath), set.sourcePath).split(sep).join('/');
      await validateComprehensionSet(fileSystem, set.setPath, {
        subject: set.subject,
        target: expectedTarget,
      });
    }
    return;
  }
  for (const file of await markdownFilesUnder(fileSystem, skillPath)) {
    const relativePath = relative(skillPath, file);
    const key = relativePath.replace(/\.md$/u, '').replaceAll('/', '-');
    await validateComprehensionSet(
      fileSystem,
      join(skillPath, 'evals', 'comprehension', `${key}.json`),
      { subject: `${name}--${key}`, target: `../../${relativePath}` },
    );
  }
};

export const validateSkillEvaluations = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  skillPath: string,
): Promise<number> => {
  const sourcePath = join(skillPath, 'SKILL.md');
  const sourceText = await fileSystem.readFile(sourcePath, 'utf8');
  const sourceFingerprint = sha256Hex(sourceText);
  const linkedText = await linkedEvidenceText(fileSystem, skillPath, sourceText);
  const evaluationPaths = await skillEvaluationPathsFor(fileSystem, skillPath);
  const rubricText = (await readOptional(fileSystem, evaluationPaths.rubricPath)) ?? '';
  if (!rubricText.trim()) {
    throw new Error(`Skill is missing a nonblank evaluation rubric: ${evaluationPaths.rubricPath}`);
  }
  const rubric = evaluationPaths.central
    ? validateEvaluationRubric(matter(rubricText).data)
    : parseSkillRubric(rubricText);
  const matrices: readonly MatrixCase[][] = await Promise.all(
    evaluationPaths.matrixPaths.map((matrixPath) =>
      evaluationMatrixFor(fileSystem, evaluationPaths, matrixPath),
    ),
  );
  // The structural cases are an extra guard; the trigger and comprehension signals are the measure,
  // so a skill with no structural case is valid.
  for (const [index, matrix] of matrices.entries()) {
    validateEvaluationMatrix(
      rubric,
      matrix,
      evaluationPaths.matrixPaths[index] ?? skillPath,
      sourceText,
      linkedText,
      sourceFingerprint,
    );
  }
  await validateTriggerQueries(fileSystem, skillPath, evaluationPaths.triggerQueriesPath);
  await validateSkillComprehension(fileSystem, skillPath, evaluationPaths);
  return evaluationPaths.matrixPaths.length;
};

export const validateAllSkills = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  skillsRoot: string,
): Promise<SkillSuiteValidationReceipt> => {
  if (!skillsRoot.startsWith('/') || !fileSystem.readdir) {
    throw new Error(
      'All-skill validation requires an absolute skills root and directory listing support.',
    );
  }
  const root = resolve(skillsRoot);
  const entries = await fileSystem.readdir(root, { withFileTypes: true });
  const skillPaths = keptSkillDirectoryNames(entries.filter((entry) => entry.isDirectory()))
    .map((name) => join(root, name))
    .sort();
  if (skillPaths.length === 0) {
    throw new Error(`No skills found under ${root}.`);
  }
  const results = await Promise.allSettled(
    skillPaths.map(async (skillPath) => {
      try {
        await validateSkill(fileSystem, skillPath);
        return {
          matrixCount: await validateSkillEvaluations(fileSystem, skillPath),
        };
      } catch (error) {
        throw new Error(`${skillPath}: ${errorMessage(error)}`);
      }
    }),
  );
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [errorMessage(result.reason)] : [],
  );
  if (failures.length > 0) {
    throw new Error(`Skill validation failed:\n${failures.join('\n')}`);
  }
  await validateInstructionSets(fileSystem, dirname(root));
  const prose = await reviewSkillProse(fileSystem, [root]);
  if (prose.findings.length > 0) {
    throw new Error(
      `Skill prose review failed: ${prose.findings
        .map(({ sourcePath, targetPath, kind }) => `${kind}: ${sourcePath} -> ${targetPath}`)
        .join('; ')}`,
    );
  }
  return {
    matrixCount: results.reduce(
      (count, result) => count + (result.status === 'fulfilled' ? result.value.matrixCount : 0),
      0,
    ),
    prose,
    skillCount: skillPaths.length,
    status: 'valid',
  };
};

const proseReview = {
  collect: async (
    fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
    readdir: NonNullable<FileSystem['readdir']>,
    path: string,
    gitignores: ReadonlyMap<string, string>,
    ignoredPaths: Set<string>,
    prosePaths: Set<string>,
  ): Promise<void> => {
    const agentsRoot = agentsRootFor(path);
    const gitignore = agentsRoot ? gitignores.get(agentsRoot) : undefined;
    if (agentsRoot && gitignore && ignoredByAgentsGitignore(agentsRoot, path, gitignore)) {
      ignoredPaths.add(path);
      return;
    }
    if (isProsePath(path)) {
      if ((await readOptional(fileSystem, path)) !== undefined) {
        prosePaths.add(path);
      }
      return;
    }
    if (extname(path)) {
      return;
    }
    const entries = await readdir(path, { withFileTypes: true });
    await Promise.all(
      entries.map(async (entry) => {
        const child = join(path, entry.name);
        if (entry.isDirectory() || isProsePath(child)) {
          await proseReview.collect(
            fileSystem,
            readdir,
            child,
            gitignores,
            ignoredPaths,
            prosePaths,
          );
        }
      }),
    );
  },
  findingFor: async (
    fileSystem: Pick<FileSystem, 'readFile'>,
    sourcePath: string,
    target: string,
    reviewedRoots: readonly string[],
  ): Promise<{
    readonly checked: boolean;
    readonly finding?: SkillProseReviewFinding;
  }> => {
    const targetWithoutAnchor = target.split('#', 1)[0] ?? '';
    if (!targetWithoutAnchor || isExternalTarget(targetWithoutAnchor)) {
      return { checked: false };
    }
    const targetPath = resolve(dirname(sourcePath), targetWithoutAnchor);
    if (!reviewedRoots.some((root) => isWithin(targetPath, root))) {
      return {
        checked: true,
        finding: { kind: 'out-of-scope-local-link', sourcePath, targetPath },
      };
    }
    const missing = (await readOptional(fileSystem, targetPath)) === undefined;
    return {
      checked: true,
      ...(missing ? { finding: { kind: 'missing-local-link', sourcePath, targetPath } } : {}),
    };
  },
  findings: async (
    fileSystem: Pick<FileSystem, 'readFile'>,
    prosePaths: ReadonlySet<string>,
    reviewedRoots: readonly string[],
  ): Promise<{
    readonly checkedLocalLinkTargets: number;
    readonly findings: readonly SkillProseReviewFinding[];
  }> => {
    const results = await Promise.all(
      [...prosePaths]
        .filter((sourcePath) => extname(sourcePath) === '.md')
        .map((sourcePath) => proseReview.sourceFindings(fileSystem, sourcePath, reviewedRoots)),
    );
    const linkResults = results.flat();
    return {
      checkedLocalLinkTargets: linkResults.filter(({ checked }) => checked).length,
      findings: linkResults.flatMap(({ finding }) => (finding ? [finding] : [])),
    };
  },
  sourceFindings: async (
    fileSystem: Pick<FileSystem, 'readFile'>,
    sourcePath: string,
    reviewedRoots: readonly string[],
  ) => {
    const source = await fileSystem.readFile(sourcePath, 'utf8');
    return Promise.all(
      localMarkdownLinkTargets(source).map((target) =>
        proseReview.findingFor(fileSystem, sourcePath, target, reviewedRoots),
      ),
    );
  },
};

export const reviewSkillProse = async (
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
  roots: readonly string[],
): Promise<SkillProseReviewReceipt> => {
  if (roots.length === 0 || roots.some((root) => !root.startsWith('/'))) {
    throw new Error('Skill prose review requires at least one absolute root.');
  }
  const readdir = fileSystem.readdir;
  if (!readdir) {
    throw new Error('Skill prose review requires directory listing support.');
  }
  const reviewedRoots = [...new Set(roots.map((root) => resolve(root)))].sort();
  const gitignores = new Map<string, string>();
  for (const agentsRoot of new Set(reviewedRoots.map(agentsRootFor))) {
    if (!agentsRoot) {
      continue;
    }
    const content = await readOptional(fileSystem, join(agentsRoot, '.gitignore'));
    if (content !== undefined) {
      gitignores.set(agentsRoot, content);
    }
  }
  const ignoredPaths = new Set<string>();
  const prosePaths = new Set<string>();
  await Promise.all(
    reviewedRoots.map((root) =>
      proseReview.collect(fileSystem, readdir, root, gitignores, ignoredPaths, prosePaths),
    ),
  );
  const linkReceipt = await proseReview.findings(fileSystem, prosePaths, reviewedRoots);
  return {
    ...linkReceipt,
    findings: [...linkReceipt.findings].sort((left, right) =>
      `${left.sourcePath}:${left.targetPath}`.localeCompare(
        `${right.sourcePath}:${right.targetPath}`,
      ),
    ),
    ignoredPaths: [...ignoredPaths].sort(),
    prosePaths: [...prosePaths].sort(),
    reviewedRoots,
  };
};
