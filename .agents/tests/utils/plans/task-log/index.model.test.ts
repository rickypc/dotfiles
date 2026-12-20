import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import type { DirectoryEntry } from '../../../../utils/filesystem.js';
import {
  archiveSuperseded,
  assembleHandoff,
  initLedger,
  ledgerPathFor,
  pairPayload,
  sweepStaleArtifacts,
  type TaskLogFileSystem,
  verifyLedger,
} from '../../../../utils/plans/task-log/index.js';

interface MemoryFile {
  content: string;
  modifiedAt: number;
}
type MemoryFileSystem = TaskLogFileSystem & { readonly files: Map<string, MemoryFile> };
interface Model {
  archived: Record<string, number>;
  generatorAt: number;
  handoff: boolean;
  ledger: boolean;
  live: Record<string, boolean>;
  payloads: Record<string, { at: number; text: string }>;
  seq: number;
  verified: boolean;
}
interface Real {
  fileSystem: MemoryFileSystem;
}
const createMemoryFileSystem = (): MemoryFileSystem => {
  const files = new Map<string, MemoryFile>();
  let clock = 1000;
  const fileAt = (path: string): MemoryFile => {
    const file = files.get(path);
    if (file === undefined) {
      throw new Error(`No such file: ${path}`);
    }
    return file;
  };
  return {
    exists: async (path) =>
      files.has(path) || [...files.keys()].some((key) => key.startsWith(`${path}/`)),
    files,
    mkdir: async () => undefined,
    modifiedAt: async (path) => fileAt(path).modifiedAt,
    readdir: async (path) => {
      const prefix = path.endsWith('/') ? path : `${path}/`;
      const names = new Set<string>();
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) {
          names.add(key.slice(prefix.length).split('/')[0] ?? '');
        }
      }
      return [...names].sort().map((name) => {
        const entry: DirectoryEntry = {
          isDirectory: () => [...files.keys()].some((key) => key.startsWith(`${prefix}${name}/`)),
          name,
        };
        return entry;
      });
    },
    readFile: async (path) => fileAt(path).content,
    rename: async (from, to) => {
      const file = fileAt(from);
      files.delete(from);
      clock += 1;
      files.set(to, { content: file.content, modifiedAt: clock });
    },
    rm: async () => {},
    writeFile: async (path, content) => {
      clock += 1;
      files.set(path, { content: String(content), modifiedAt: clock });
    },
  };
};
const AGENTS_ROOT = '/runtime/.agents';
const ARTIFACTS = '/runtime/art';
const ARCHIVE_ROOT = '/runtime/archive';
const GENERATOR = '/runtime/gen.json';
const HANDOFF_OUTPUT = '/runtime/handoff.md';
const LEDGER = ledgerPathFor(AGENTS_ROOT, 'ws', 'rule-set');
const NAMES = ['a.wav', 'b.wav', 'c.wav'];
const agreeOnVerify = async (model: Model, real: Real): Promise<void> => {
  const receipt = await verifyLedger(real.fileSystem, LEDGER);
  expect(receipt.ledgerExists).toBe(model.ledger);
  expect(receipt.status).toBe(model.verified ? 'verified' : 'unverified');
  expect(receipt.locations.every(({ exists }) => exists)).toBe(true);
};
const archivePathOf = (name: string, count: number): string =>
  `${ARCHIVE_ROOT}/_stale-${name.replaceAll('.', '-')}/${name}${count === 0 ? '' : `.${count}`}`;
const artifactOf = (name: string): string => `${ARTIFACTS}/${name}`;
const keysOf = (real: Real): string[] => [...real.fileSystem.files.keys()].sort();
const rewriteLedger = async (real: Real, change: (ledger: string) => string): Promise<void> => {
  const ledger = real.fileSystem.files.get(LEDGER)?.content ?? '';
  await real.fileSystem.writeFile(LEDGER, change(ledger), 'utf8');
};
const init: fc.AsyncCommand<Model, Real> = {
  check: (model) => !model.ledger,
  run: async (model, real) => {
    const receipt = await initLedger({
      agentsRoot: AGENTS_ROOT,
      fileSystem: real.fileSystem,
      taskSlug: 'rule-set',
      workspaceSlug: 'ws',
    });
    model.ledger = true;
    expect(receipt.ledgerPath).toBe(LEDGER);
    await agreeOnVerify(model, real);
  },
  toString: () => 'init',
};
const verify: fc.AsyncCommand<Model, Real> = {
  check: () => true,
  run: (model, real) => agreeOnVerify(model, real),
  toString: () => 'verify',
};
const markVerified: fc.AsyncCommand<Model, Real> = {
  check: (model) => model.ledger,
  run: async (model, real) => {
    await rewriteLedger(real, (ledger) =>
      ledger.replace('verified|no', 'verified|yes\nbun run build'),
    );
    model.verified = true;
    await agreeOnVerify(model, real);
  },
  toString: () => 'markVerified',
};
const fillHandoff: fc.AsyncCommand<Model, Real> = {
  check: (model) => model.ledger,
  run: async (model, real) => {
    await rewriteLedger(real, (ledger) =>
      ledger
        .replaceAll(/^(goal|placement|skills|done)\|$/gmu, '$1|filled')
        .replace('<!-- task-log:lessons\n-->', '<!-- task-log:lessons\none lesson\n-->'),
    );
    model.handoff = true;
  },
  toString: () => 'fillHandoff',
};
const handoff: fc.AsyncCommand<Model, Real> = {
  check: (model) => model.ledger,
  run: async (model, real) => {
    const outcome = await assembleHandoff(real.fileSystem, LEDGER, HANDOFF_OUTPUT).then(
      (assembly) => assembly.lessonCount,
      (error: Error) => error.message,
    );
    expect(outcome).toBe(
      model.handoff ? 1 : 'The handoff slots are empty: goal, placement, skills, done.',
    );
    expect(real.fileSystem.files.has(HANDOFF_OUTPUT)).toBe(model.handoff);
  },
  toString: () => 'handoff',
};
const addArtifact = (name: string): fc.AsyncCommand<Model, Real> => ({
  check: (model) => model.live[name] !== true,
  run: async (model, real) => {
    await real.fileSystem.writeFile(artifactOf(name), `bytes-${name}`, 'utf8');
    model.seq += 1;
    model.live[name] = true;
    expect(await real.fileSystem.exists(artifactOf(name))).toBe(true);
  },
  toString: () => `addArtifact(${name})`,
});
const pair = (name: string, text: string): fc.AsyncCommand<Model, Real> => ({
  check: (model) => model.live[name] === true,
  run: async (model, real) => {
    const receipt = await pairPayload(real.fileSystem, artifactOf(name), text);
    model.seq += 1;
    model.payloads[name] = { at: model.seq, text };
    expect(receipt.roundTrip).toBe(true);
    expect(receipt.payloadBytes).toBe(Buffer.byteLength(text, 'utf8'));
    expect(real.fileSystem.files.get(`${artifactOf(name)}.payload.txt`)?.content).toBe(text);
  },
  toString: () => `pair(${name},${text})`,
});
const regenerate: fc.AsyncCommand<Model, Real> = {
  check: () => true,
  run: async (model, real) => {
    await real.fileSystem.writeFile(GENERATOR, `rules-${model.seq}`, 'utf8');
    model.seq += 1;
    model.generatorAt = model.seq;
  },
  toString: () => 'regenerate',
};
const stale: fc.AsyncCommand<Model, Real> = {
  check: (model) =>
    model.generatorAt >= 0
    && (Object.keys(model.payloads).length > 0 || Object.values(model.live).some(Boolean)),
  run: async (model, real) => {
    const receipt = await sweepStaleArtifacts(real.fileSystem, GENERATOR, ARTIFACTS);
    const expected = NAMES.filter(
      (name) =>
        model.live[name] === true && (model.payloads[name]?.at ?? Infinity) < model.generatorAt,
    ).map(artifactOf);
    expect(receipt.staleArtifacts.map(({ artifactPath }) => artifactPath).sort()).toEqual(expected);
    expect(receipt.sweptCount).toBe(Object.keys(model.payloads).length);
  },
  toString: () => 'stale',
};
const archive = (name: string): fc.AsyncCommand<Model, Real> => ({
  check: (model) => model.live[name] === true,
  run: async (model, real) => {
    const before = keysOf(real);
    const target = archivePathOf(name, model.archived[name] ?? 0);
    const receipt = await archiveSuperseded(real.fileSystem, artifactOf(name), ARCHIVE_ROOT, {
      write: true,
    });
    model.live[name] = false;
    model.archived[name] = (model.archived[name] ?? 0) + 1;
    expect(receipt.archivePath).toBe(target);
    expect(real.fileSystem.files.get(target)?.content).toBe(`bytes-${name}`);
    expect(keysOf(real)).toEqual(
      [...before.filter((key) => key !== artifactOf(name)), target].sort(),
    );
  },
  toString: () => `archive(${name})`,
});
const preview = (name: string): fc.AsyncCommand<Model, Real> => ({
  check: (model) => model.live[name] === true,
  run: async (model, real) => {
    const before = keysOf(real);
    const receipt = await archiveSuperseded(real.fileSystem, artifactOf(name), ARCHIVE_ROOT);
    expect(receipt.status).toBe('previewed');
    expect(receipt.archivePath).toBe(archivePathOf(name, model.archived[name] ?? 0));
    expect(keysOf(real)).toEqual(before);
  },
  toString: () => `preview(${name})`,
});
const name = fc.constantFrom(...NAMES);
const commands = [
  fc.constant(init),
  fc.constant(verify),
  fc.constant(markVerified),
  fc.constant(fillHandoff),
  fc.constant(handoff),
  fc.constant(regenerate),
  fc.constant(stale),
  name.map(addArtifact),
  name.map(archive),
  name.map(preview),
  fc.tuple(name, fc.stringMatching(/^[a-z]{0,8}$/u)).map(([target, text]) => pair(target, text)),
];
describe('task log resume-flow model', () => {
  test('any verb sequence keeps init, pair, stale, archive and handoff equal to the model', async () => {
    const outcome = await fc
      .assert(
        fc.asyncProperty(fc.commands(commands, { maxCommands: 40, size: 'max' }), async (list) => {
          const setup = (): { model: Model; real: Real } => ({
            model: {
              archived: {},
              generatorAt: -1,
              handoff: false,
              ledger: false,
              live: {},
              payloads: {},
              seq: 0,
              verified: false,
            },
            real: { fileSystem: createMemoryFileSystem() },
          });
          await fc.asyncModelRun(setup, list);
        }),
      )
      .then(
        () => 'held',
        (error: Error) => error.message,
      );
    expect(outcome).toBe('held');
  });
});
