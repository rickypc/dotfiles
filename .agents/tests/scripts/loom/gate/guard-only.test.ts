import { describe, expect, mock, test } from 'bun:test';
import { type GuardOnlyOps, recordGuardOnly } from '../../../../scripts/loom/gate/guard-only.js';
import type { GateTarget } from '../../../../scripts/loom/gate/paths.js';
import type { CommandResult, CommandSpec } from '../../../../utils/contracts.js';
import { renderAtomMap } from '../../../../utils/quality-engine/atom/build.js';
import {
  normalizeText,
  sha256Hex,
  sourceUnits,
} from '../../../../utils/quality-engine/atom/index.js';

interface Receipt {
  readonly decision: string;
  readonly documentSha256: string;
  readonly fingerprint: string;
  readonly reason: string;
  readonly selfSha256: string;
  readonly setSha256: string;
}

const ROOT = '/r';
const TARGET: GateTarget = {
  document: 'a.md',
  receiptPath: 'evals/receipts/a.json',
  setPath: 'evals/sets/a.json',
};
const BEFORE = 'Alpha rule applies always here.\n\nBeta rule applies never there.\n';
const SET_TEXT = '{"queries":[]}';
const atomMapFor = (text: string): string =>
  renderAtomMap({
    atoms: sourceUnits(text).map((unit) => {
      const textSha256 = sha256Hex(normalizeText(unit.text));
      return {
        behavioral: false,
        harmful: 0,
        helpful: 0,
        id: `r-${textSha256.slice(0, 10)}`,
        placements: [{ headingPath: [...unit.headingPath] }],
        precedence: 0,
        probeIds: ['train-01'],
        status: 'active' as const,
        tags: [],
        textSha256,
      };
    }),
    sensitivity: [],
    source: 'a.md',
  });

const sha = (text: string): string => `sha:${text.length}:${text.slice(0, 8)}`;

const previousReceipt: Receipt = {
  decision: 'improved',
  documentSha256: 'old',
  fingerprint: 'reader-1',
  reason: '',
  selfSha256: 'seal',
  setSha256: sha(SET_TEXT),
};

const makeOps = (current = 'reader-1'): GuardOnlyOps<Receipt> => ({
  currentFingerprint: () => current,
  fingerprintMatches: (left, right) => left === right,
  formatReceipt: (receipt) => JSON.stringify(receipt),
  parse: (content) => JSON.parse(content) as Receipt,
  sealReceipt: (receipt, hash) => ({ ...receipt, selfSha256: hash(JSON.stringify(receipt)) }),
});

const attempt = async (
  options: {
    readonly document?: string;
    readonly files?: Record<string, string>;
    readonly heads?: Record<string, string>;
    readonly ops?: GuardOnlyOps<Receipt>;
    readonly previous?: Receipt | null;
    readonly set?: string | null;
  } = {},
) => {
  const written: Record<string, string> = {};
  const out: string[] = [];
  const files: Record<string, string> = {
    [`${ROOT}/a.md`]: options.document ?? BEFORE,
    ...(options.set === null ? {} : { [`${ROOT}/evals/sets/a.json`]: options.set ?? SET_TEXT }),
    ...(options.previous === null
      ? {}
      : { [`${ROOT}/evals/receipts/a.json`]: JSON.stringify(options.previous ?? previousReceipt) }),
    ...options.files,
  };
  const heads = options.heads ?? {
    'a.md': BEFORE,
    'evals/atoms/a.md': atomMapFor(BEFORE),
  };
  const executor = mock(async (spec: CommandSpec): Promise<CommandResult> => {
    const head = heads[(spec.args[1] ?? '').replace('HEAD:./', '')];
    return head === undefined
      ? { code: 128, stderr: 'missing', stdout: '' }
      : { code: 0, stderr: '', stdout: head };
  });
  const accepted = await recordGuardOnly(
    TARGET,
    {
      agentsRoot: ROOT,
      executor,
      readText: async (file) => files[file],
      sha256: sha,
      write: (message) => out.push(message),
      writeText: async (file, content) => {
        written[file] = content;
      },
    },
    options.ops ?? makeOps(),
  );
  return { accepted, out: out.join(''), written };
};

describe('recordGuardOnly', () => {
  test('reseals the prior measurement over a rewrite that keeps every atom', async () => {
    const rewrite = 'Alpha rule applies always here.\n\nBeta rule applies never there.\n\n';
    const { accepted, out, written } = await attempt({ document: rewrite });
    expect(accepted).toBe(true);
    expect(out).toBe('ACCEPTED a.md (guard-only) carrying the prior measurement\n');
    const receipt = JSON.parse(written[`${ROOT}/evals/receipts/a.json`] ?? '') as Receipt;
    expect(receipt.decision).toBe('guard-only');
    expect(receipt.documentSha256).toBe(sha(rewrite));
    expect(receipt.setSha256).toBe(sha(SET_TEXT));
    expect(receipt.fingerprint).toBe('reader-1');
    expect(receipt.reason).toBe('');
  });

  test('refuses a rewrite that loses an atom and writes no receipt', async () => {
    const { accepted, out, written } = await attempt({
      document: 'Alpha rule applies always here.\n',
    });
    expect(accepted).toBe(false);
    expect(out).toContain('REJECTED a.md (guard-only)');
    expect(out).toContain('a.md lost atom');
    expect(written).toEqual({});
  });

  test('refuses a document with no atom map at HEAD', async () => {
    const { accepted, out } = await attempt({ heads: { 'a.md': BEFORE } });
    expect(accepted).toBe(false);
    expect(out).toContain('has no atom map at HEAD');
  });

  test('refuses when there is no prior receipt to carry', async () => {
    const { accepted, out, written } = await attempt({ previous: null });
    expect(accepted).toBe(false);
    expect(out).toContain('needs a prior receipt to carry');
    expect(written).toEqual({});
  });

  test('refuses an unparseable prior receipt as no prior receipt', async () => {
    const ops: GuardOnlyOps<Receipt> = { ...makeOps(), parse: () => undefined };
    const { accepted, out } = await attempt({ ops });
    expect(accepted).toBe(false);
    expect(out).toContain('needs a prior receipt to carry');
  });

  test('refuses when the comprehension set changed since the prior receipt', async () => {
    const { accepted, out } = await attempt({ set: '{"queries":[{"id":"train-02"}]}' });
    expect(accepted).toBe(false);
    expect(out).toContain('The comprehension set changed since the prior receipt');
  });

  test('refuses when the reader changed since the prior receipt', async () => {
    const { accepted, out } = await attempt({ ops: makeOps('reader-2') });
    expect(accepted).toBe(false);
    expect(out).toContain('The reader changed since the prior receipt');
  });

  test('reports every reason at once', async () => {
    const { out } = await attempt({
      document: 'Alpha rule applies always here.\n',
      ops: makeOps('reader-2'),
      set: '{}',
    });
    expect(out.split('\n').filter((line) => line.startsWith('  - '))).toHaveLength(3);
  });

  test('refuses a document or comprehension set that is missing', async () => {
    const { accepted, out } = await attempt({ set: null });
    expect(accepted).toBe(false);
    expect(out).toContain('The document or its comprehension set is missing.');
  });
});
