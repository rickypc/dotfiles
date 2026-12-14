import { describe, expect, mock, test } from 'bun:test';
import { renderAtomMap } from '../../../../scripts/evals/engine/atom/build.js';
import {
  normalizeText,
  sha256Hex,
  sourceUnits,
} from '../../../../scripts/evals/engine/atom/index.js';
import {
  type Fingerprint,
  parseReceipt,
  type Receipt,
  receiptSealed,
  receiptText,
  sealReceipt,
} from '../../../../scripts/evals/engine/target.js';
import { recordGuardOnly } from '../../../../scripts/evals/gate/guard-only.js';
import type { GateTarget } from '../../../../scripts/evals/gate/paths.js';
import type { CommandResult, CommandSpec } from '../../../../utils/contracts.js';

const fingerprintOf = (version: string): Fingerprint => ({
  bundleSha256: 'bundle',
  maxNewTokens: 16,
  modelRevision: 'model',
  readerVersion: version,
});

const ROOT = '/r';
const TARGET: GateTarget = {
  document: 'a.md',
  receiptPath: 'corpus/receipts/a.json',
  setPath: 'corpus/sets/a.json',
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

const previousFields = {
  baseline: null,
  decision: 'improved',
  document: 'a.md',
  documentSha256: 'old',
  fingerprint: fingerprintOf('reader-1'),
  measurement: {
    trainFailed: [],
    trainPassed: ['train-01'],
    validationPassed: 1,
    validationTotal: 1,
  },
  reason: '',
  schema: 2,
  setPath: 'corpus/sets/a.json',
  setSha256: sha(SET_TEXT),
} as const;

const sealedWith = (fields: object): Receipt =>
  sealReceipt(fields as unknown as Parameters<typeof sealReceipt>[0], sha);

const previousReceipt = sealedWith(previousFields);

const wordCount = (text: string): number => text.split(/\s+/u).filter((word) => word !== '').length;

const attempt = async (
  options: {
    readonly counter?: ((text: string) => number) | string | null;
    readonly document?: string;
    readonly files?: Record<string, string>;
    readonly heads?: Record<string, string>;
    readonly parse?: (content: string) => Receipt | undefined;
    readonly previous?: Receipt | null;
    readonly reader?: string;
    readonly set?: string | null;
  } = {},
) => {
  const counter = options.counter === undefined ? wordCount : options.counter;
  const written: Record<string, string> = {};
  const out: string[] = [];
  const files: Record<string, string> = {
    [`${ROOT}/a.md`]: options.document ?? BEFORE,
    ...(options.set === null ? {} : { [`${ROOT}/corpus/sets/a.json`]: options.set ?? SET_TEXT }),
    ...(options.previous === null
      ? {}
      : { [`${ROOT}/corpus/receipts/a.json`]: receiptText(options.previous ?? previousReceipt) }),
    ...options.files,
  };
  const heads = options.heads ?? {
    'a.md': BEFORE,
    'corpus/atoms/a.md': atomMapFor(BEFORE),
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
      ...(counter === null ? {} : { tokenCounter: async () => counter }),
      write: (message) => out.push(message),
      writeText: async (file, content) => {
        written[file] = content;
      },
    },
    fingerprintOf(options.reader ?? 'reader-1'),
    options.parse ?? parseReceipt,
  );
  return { accepted, out: out.join(''), written };
};

describe('recordGuardOnly', () => {
  test('reseals the prior measurement over a rewrite that keeps every atom', async () => {
    const rewrite = 'Alpha rule applies always here.\n\nBeta rule applies never there.\n\n';
    const { accepted, out, written } = await attempt({ document: rewrite });
    expect(accepted).toBe(true);
    expect(out).toBe('ACCEPTED a.md (guard-only) carrying the prior measurement\n');
    const receipt = parseReceipt(written[`${ROOT}/corpus/receipts/a.json`] ?? '') as Receipt;
    expect(receiptSealed(receipt, sha)).toBe(true);
    expect(receipt.decision).toBe('guard-only');
    expect(receipt.documentSha256).toBe(sha(rewrite));
    expect(receipt.setSha256).toBe(sha(SET_TEXT));
    expect(receipt.fingerprint).toEqual(fingerprintOf('reader-1'));
    expect(receipt.measurement).toEqual(previousReceipt.measurement);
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
    const { accepted, out } = await attempt({ parse: () => undefined });
    expect(accepted).toBe(false);
    expect(out).toContain('needs a prior receipt to carry');
  });

  test('refuses when the comprehension set changed since the prior receipt', async () => {
    const { accepted, out } = await attempt({ set: '{"queries":[{"id":"train-02"}]}' });
    expect(accepted).toBe(false);
    expect(out).toContain('The comprehension set changed since the prior receipt');
  });

  test('refuses when the reader changed since the prior receipt', async () => {
    const { accepted, out } = await attempt({ reader: 'reader-2' });
    expect(accepted).toBe(false);
    expect(out).toContain('The reader changed since the prior receipt');
  });

  test('reports every reason at once', async () => {
    const { out } = await attempt({
      document: 'Alpha rule applies always here.\n',
      reader: 'reader-2',
      set: '{}',
    });
    expect(out.split('\n').filter((line) => line.startsWith('  - '))).toHaveLength(3);
  });

  test('refuses a prior receipt whose seal does not verify and writes no receipt', async () => {
    const { accepted, out, written } = await attempt({
      previous: { ...previousReceipt, selfSha256: 'forged' },
    });
    expect(accepted).toBe(false);
    expect(out).toContain('The prior receipt was edited by hand: its seal does not match.');
    expect(written).toEqual({});
  });

  test('refuses a prior receipt recorded for another document and writes no receipt', async () => {
    const { accepted, out, written } = await attempt({
      previous: sealedWith({ ...previousFields, document: 'b.md' }),
    });
    expect(accepted).toBe(false);
    expect(out).toContain('The prior receipt is for b.md, not a.md.');
    expect(written).toEqual({});
  });

  test('refuses a rewrite that grows Gemma tokens and writes no receipt', async () => {
    const { accepted, out, written } = await attempt({
      document: `${BEFORE}\nGamma rule adds more words.\n`,
    });
    expect(accepted).toBe(false);
    expect(out).toContain('grows by 5 Gemma tokens');
    expect(written).toEqual({});
  });

  test('accepts a rewrite that shrinks while keeping every atom', async () => {
    const { accepted } = await attempt({
      counter: (text) => (text.endsWith('\n\n') ? 1 : 2),
      document: 'Alpha rule applies always here.\n\nBeta rule applies never there.\n\n',
    });
    expect(accepted).toBe(true);
  });

  test('refuses a rewrite when no token counter is configured', async () => {
    const { accepted, out, written } = await attempt({ counter: null });
    expect(accepted).toBe(false);
    expect(out).toContain('no token counter is configured');
    expect(written).toEqual({});
  });

  test('refuses a rewrite when the token counter cannot load', async () => {
    const { accepted, out } = await attempt({ counter: 'The Gemma tokenizer files are missing.' });
    expect(accepted).toBe(false);
    expect(out).toContain('The Gemma tokenizer files are missing.');
  });

  test('refuses a document or comprehension set that is missing', async () => {
    const { accepted, out } = await attempt({ set: null });
    expect(accepted).toBe(false);
    expect(out).toContain('The document or its comprehension set is missing.');
  });
});
