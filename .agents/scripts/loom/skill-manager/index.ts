import { agentsRootOf } from '../../../utils/agents-root.js';
import type { CommandDeclaration } from '../../../utils/cli/declaration.js';
import { runMain } from '../../../utils/cli/index.js';
import { type FileSystem, nodeFileSystem, readText } from '../../../utils/filesystem.js';
import { auditAtoms } from '../../../utils/quality-engine/atom/audit.js';
import { rebuildAtomMaps } from '../../../utils/quality-engine/atom/build.js';
import { renderActionPacket } from '../../../utils/quality-engine/packet.js';
import type { WorkflowState } from '../../../utils/quality-engine/state.js';
import {
  createSkillManagerPacket,
  evaluateSkillManagerBatch,
  initializeSkill,
  parseMatrixJsonl,
  reviewSkillProse,
  validateSkill,
} from '../../../utils/skill-manager/index.js';
import { atomGateDeps, atomGateProblems } from './atom-gate.js';
import { buildCommand, type SkillManagerOverrides } from './command.js';
import { runSkillManagerEvaluation, runSkillManagerRatchet } from './evaluation.js';
import { defaultLibrarianDeps, runLibrarian } from './librarian.js';
import { runBalance, runRegister } from './maintain.js';
import { runLedgerMigrate } from './migrate.js';
import { defaultSealDeps, runSeal } from './seal.js';
import { runTrain } from './train.js';
import { usage } from './usage.js';

type Route = (
  args: readonly string[],
  read: (path: string) => Promise<string | Buffer>,
  write: (message: string) => void,
  fileSystem: FileSystem,
) => Promise<void>;

const defaultRead = readText.bind(undefined, nodeFileSystem);

const batchPairsFor = (
  args: readonly string[],
): readonly {
  readonly matrixPath: string;
  readonly targetSkillPath: string;
}[] => {
  const pairs = args.slice(3);
  if (
    !args[1]
    || (args[2] !== 'baseline' && args[2] !== 'candidate')
    || pairs.length === 0
    || pairs.length % 2 !== 0
  ) {
    throw new Error(usage());
  }
  const parsed = Array.from({ length: pairs.length / 2 }, (_, index) => ({
    matrixPath: pairs[index * 2] ?? '',
    targetSkillPath: pairs[index * 2 + 1] ?? '',
  }));
  if (
    parsed.some(
      ({ matrixPath, targetSkillPath }) =>
        !matrixPath.startsWith('/')
        || !matrixPath.endsWith('.jsonl')
        || !targetSkillPath.startsWith('/')
        || !targetSkillPath.endsWith('/SKILL.md'),
    )
  ) {
    throw new Error(
      'batch requires absolute <matrix-jsonl-path> values and absolute <skill-file-path> values ending in /SKILL.md.',
    );
  }
  return parsed;
};

const librarian: Route = (args, _read, write) => runLibrarian(args, write, defaultLibrarianDeps);

const runAtoms = async (
  args: readonly string[],
  write: (message: string) => void,
  fileSystem: FileSystem,
): Promise<void> => {
  const flags = args.slice(1).filter((arg) => arg === '--write');
  const [agentsRoot, ownerId, ...extra] = args.slice(1).filter((arg) => arg !== '--write');
  if (flags.length > 1 || extra.length > 0 || !agentsRoot?.startsWith('/')) {
    throw new Error(usage());
  }
  const report = await rebuildAtomMaps(fileSystem, agentsRoot, {
    ownerId,
    write: flags.length === 1,
  });
  write(JSON.stringify(report, null, 2));
};

const runAudit = async (
  args: readonly string[],
  write: (message: string) => void,
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
): Promise<void> => {
  const check = args.includes('--check');
  const [, agentsRoot, ownerId, ...extra] = args.filter((arg) => arg !== '--check');
  if (!agentsRoot?.startsWith('/') || extra.length > 0 || (check && ownerId !== undefined)) {
    throw new Error(usage());
  }
  if (check) {
    const problems = await atomGateProblems(atomGateDeps(fileSystem, agentsRoot), fileSystem);
    if (problems.length > 0) {
      throw new Error(`Atom gate failed:\n${problems.join('\n')}`);
    }
    write('atom-maps: passed - every instruction document has an atom map that audits clean.');
    return;
  }
  write(JSON.stringify({ owners: await auditAtoms(fileSystem, agentsRoot, ownerId) }, null, 2));
};

const runBatch = async (
  args: readonly string[],
  read: (path: string) => Promise<string | Buffer>,
  write: (message: string) => void,
): Promise<void> => {
  const pairs = batchPairsFor(args);
  const sources = await Promise.all(
    pairs.map(async ({ matrixPath, targetSkillPath }) => {
      const [matrixContent, sourceContent] = await Promise.all([
        read(matrixPath),
        read(targetSkillPath),
      ]);
      return {
        matrix: parseMatrixJsonl(String(matrixContent)),
        matrixPath,
        sourceText: String(sourceContent),
        targetSkillPath,
      };
    }),
  );
  write(
    JSON.stringify(
      evaluateSkillManagerBatch(args[1] ?? '', args[2] as 'baseline' | 'candidate', sources),
      null,
      2,
    ),
  );
};

const runInit = async (
  args: readonly string[],
  write: (message: string) => void,
  fileSystem: FileSystem,
): Promise<void> => {
  if (args.length !== 3 || !args[1]?.startsWith('/') || !args[2]) {
    throw new Error(usage());
  }
  write(JSON.stringify(await initializeSkill(fileSystem, args[1], args[2]), null, 2));
};

const runPacket = (args: readonly string[], write: (message: string) => void): void => {
  const [, reviewId, state, targetSkillPath, failedAssertionIds] = args;
  if (
    args[0] !== 'packet'
    || !reviewId
    || !state
    || !targetSkillPath
    || args.length < 4
    || args.length > 5
  ) {
    throw new Error(usage());
  }
  write(
    renderActionPacket(
      createSkillManagerPacket({
        failedAssertionIds: failedAssertionIds?.split(',').filter(Boolean) ?? [],
        reviewId,
        state: state as WorkflowState,
        targetSkillPath,
      }),
    ),
  );
};

const runReview = async (
  args: readonly string[],
  write: (message: string) => void,
  fileSystem: Pick<FileSystem, 'readFile' | 'readdir'>,
): Promise<void> => {
  const roots = args.slice(1);
  if (roots.length === 0 || roots.some((root) => !root.startsWith('/'))) {
    throw new Error(usage());
  }
  write(JSON.stringify(await reviewSkillProse(fileSystem, roots), null, 2));
};

const runValidate = async (
  args: readonly string[],
  write: (message: string) => void,
  fileSystem: Pick<FileSystem, 'readFile'>,
): Promise<void> => {
  if (args.length !== 2 || !args[1]?.startsWith('/')) {
    throw new Error(usage());
  }
  write(JSON.stringify(await validateSkill(fileSystem, args[1]), null, 2));
};

const ROUTES: Readonly<Record<string, Route>> = {
  atoms: (args, _read, write, fileSystem) => runAtoms(args, write, fileSystem),
  audit: (args, _read, write, fileSystem) => runAudit(args, write, fileSystem),
  balance: (args, _read, write, fileSystem) => runBalance(args, write, fileSystem, usage),
  batch: (args, read, write) => runBatch(args, read, write),
  check: librarian,
  commit: librarian,
  evaluate: (args, read, write) => runSkillManagerEvaluation(args, read, write, usage),
  init: (args, _read, write, fileSystem) => runInit(args, write, fileSystem),
  'ledger-migrate': (args, _read, write, fileSystem) =>
    runLedgerMigrate(args, write, fileSystem, agentsRootOf(import.meta.dir), usage),
  propose: librarian,
  ratchet: (args, read, write) => runSkillManagerRatchet(args, read, write, usage),
  register: (args, _read, write, fileSystem) => runRegister(args, write, fileSystem, usage),
  review: (args, _read, write, fileSystem) => runReview(args, write, fileSystem),
  seal: (args, _read, write) => runSeal(args, write, defaultSealDeps()),
  train: (args, _read, write, fileSystem) => runTrain(args, write, fileSystem),
  validate: (args, _read, write, fileSystem) => runValidate(args, write, fileSystem),
};

export const run = async (
  args: readonly string[],
  read: (path: string) => Promise<string | Buffer> = defaultRead,
  write: (message: string) => void = console.log,
  fileSystem: FileSystem = nodeFileSystem,
): Promise<void> => {
  const [command] = args;
  if (command !== undefined && Object.hasOwn(ROUTES, command)) {
    return ROUTES[command](args, read, write, fileSystem);
  }
  return runPacket(args, write);
};

export const createCommand = (overrides: SkillManagerOverrides = {}): CommandDeclaration<unknown> =>
  buildCommand(run, overrides);

export const command = createCommand();

void runMain(command, import.meta.main);
