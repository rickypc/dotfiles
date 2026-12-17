/**
 * reflow-band.test.ts - band-mode greedy max-fill goldens (s43-s76) plus the
 * link-atom owner-rule goldens (s77-s79).
 * Scope: shared-suite-integration - the SUT (utils/content-writer/reflow/file.ts and its local
 * engine utils/content-writer/reflow/index.ts) stay real; every fixture is inline, so no
 * filesystem boundary is touched.
 */

import { describe, expect, test } from 'bun:test';
import {
  classifyFile,
  DEFAULT_OPTIONS,
  type LineRec,
  overLimitClass,
  reflowText,
  residualOverLimitLines,
  verifyInvariants,
} from '../../../../utils/content-writer/reflow/file.js';
import {
  BAND_FLOOR,
  cpLen,
  type ReflowOptions,
  tokenize,
  WIDTH,
} from '../../../../utils/content-writer/reflow/index.js';

const aidpGateAuthored = [
  "- **Configured Final Gate.** Verify the final-gate command string against the project's",
  '  `package.json` or `aidx.json` BEFORE writing the plan; the gate is `bun run test` (the agents-root',
  "  default) when no project override exists, otherwise it is `aidx.json`'s `finalGate`, otherwise the",
  '  configured project gate. For npm-based projects the equivalent is',
  "  `npm run test && npm run test:e2e` (or whichever string the project's `test` and `test:e2e`",
  '  scripts compose). Do NOT invent a plausible-looking chain such as',
  '  `npm run test:lint && npm run test:unit && npm run test:e2e && npm run build` - that string is',
  '  wrong on most projects; verify first, then name the gate.',
].join('\n');

const aidpQuoteAuthored = [
  '- A framework, library, command, gate string, or API shape inferred from "how these projects usually',
  '  work" rather than verified against the repo or `package.json`.',
].join('\n');

const aidpQuoteExpected = [
  '- A framework, library, command, gate string, or API shape inferred from',
  '  "how these projects usually work" rather than verified against the repo or `package.json`.',
].join('\n');

const aidxCloseoutAuthored = [
  "After execution, AIDX must complete the plan's closeout before considering retirement. It must",
  'atomically update every successful workflow item to `[x]`, mark intentionally skipped items `[-]`',
  'with a reason, leave no `[ ]`, `[~]`, or `[!]` item, set frontmatter `status` to `completed`, and',
  'validate the updated plan at its same absolute path with',
  '`bun <agents-root>/scripts/plans/aidx-completed-validator.ts <absolute-plan-path>`. That validator',
  'owns the completed-plan contract; never reuse `aidp-plan-validator.ts`, which requires an unchecked',
  'pending plan and rejects a completed closeout. A stale `pending` field is not evidence that',
  'execution is incomplete, but it is also not permission to infer completion: the current checklist,',
  'receipts, acceptance mapping, and final gate must all prove the terminal state. If AIDX cannot write',
  'or validate this closeout, it must stop and must not distill or remove the plan.',
].join('\n');

const biomeOrderAuthored = [
  '3. **Declaration order:** Run the CST inspection for every selected path. For',
  '   `passed`, make no order edit. For `failed`, require a non-null action',
  '   packet, read every `requiredActionGroups` entry, and immediately apply the',
  '   packet through `declaration-order.ts --apply <one-allowed-path>`; move only',
  "   whole declarations in the packet's `allowedPaths`. The packet is an",
  '   executable repair instruction, not report-only output. For `blocked`, report',
  '   the duplicate, shadowing, or cycle and make no edit.',
].join('\n');

const biomeOrderExpected = [
  '3. **Declaration order:** Run the CST inspection for every selected path. For `passed`, make no',
  '   order edit. For `failed`, require a non-null action packet, read every `requiredActionGroups`',
  '   entry, and immediately apply the packet through',
  "   `declaration-order.ts --apply <one-allowed-path>`; move only whole declarations in the packet's",
  '   `allowedPaths`. The packet is an executable repair instruction, not report-only output. For',
  '   `blocked`, report the duplicate, shadowing, or cycle and make no edit.',
].join('\n');

const btgScopeAuthored = [
  'The default scope is `isolated-unit`. In `shared-suite-integration`, the SUT and local',
  'helpers remain real, local relative modules are not registered with `mock.module()`, and',
  'process/filesystem/network/package/global boundaries still require explicit mocks. This scope is an',
  'explicit preservation decision, not a bypass.',
  '',
  'For a globally owned browser-runtime exception, the canonical test may live at',
  '`<owner-root>/tests/runtime/<sut-name>.test.ts`; **do not copy or symlink** the',
  'SUT. Import `mock` from `bun:test`; never use `spyOn` or a live `mock` boundary.',
].join('\n');

const btgScopeExpected = [
  'The default scope is `isolated-unit`. In `shared-suite-integration`, the SUT and local helpers',
  'remain real, local relative modules are not registered with `mock.module()`, and',
  'process/filesystem/network/package/global boundaries still require explicit mocks. This scope is an',
  'explicit preservation decision, not a bypass.',
  '',
  'For a globally owned browser-runtime exception, the canonical test may live at',
  '`<owner-root>/tests/runtime/<sut-name>.test.ts`; **do not copy or symlink** the SUT. Import `mock`',
  'from `bun:test`; never use `spyOn` or a live `mock` boundary.',
].join('\n');

const eecMapAuthored = [
  'This contract incorporates the reviewed language common/profile guidance,',
  'architect/developer/product/quality/security/design/delivery role contracts,',
  'shared evidence, brownfield, work-packet, verification, and rules-reading',
  'guidance, plus the useful construction, requirements, UI, NFR, reverse',
  'engineering, and recovery obligations. Runtime scripts, lifecycle state,',
  'duplicated stage machinery, and implementation-specific examples were not',
  'copied because execution must remain plan-directed and project-owned.',
].join('\n');

const eecMapExpected = [
  'This contract incorporates the reviewed language common/profile guidance,',
  'architect/developer/product/quality/security/design/delivery role contracts, shared evidence,',
  'brownfield, work-packet, verification, and rules-reading guidance, plus the useful construction,',
  'requirements, UI, NFR, reverse engineering, and recovery obligations. Runtime scripts, lifecycle',
  'state, duplicated stage machinery, and implementation-specific examples were not copied because',
  'execution must remain plan-directed and project-owned.',
].join('\n');

const footAuthored = [
  'Text with a footnote reference here.[^10]',
  '',
  '[^10]: A narrow authored footnote definition whose content is',
  '   wrapped under the band and must refill to the max-fill wrap.',
  '',
  '[^1000]: A wider label whose continuation alignment shifts by the wider marker and must also refill now.',
].join('\n');

const footExpected = [
  'Text with a footnote reference here.[^10]',
  '',
  '[^10]: A narrow authored footnote definition whose content is wrapped under the band and must refill',
  '       to the max-fill wrap.',
  '',
  '[^1000]: A wider label whose continuation alignment shifts by the wider marker and must also refill',
  '         now.',
].join('\n');

const lazyAuthored = [
  '> 1. A lazy blockquote item keeps its lazy continuation',
  '     untouched because re-emitting a lazy region is not deterministic.',
].join('\n');

// A prose continuation indented under the marker's content column is a lazy
// continuation: CommonMark keeps it inside the item, so the item regroups and
// the wrap realigns every continuation under the content column.
const lazyItemAuthored = [
  '3. **Definition:** Specify layout, type, color, spacing, hierarchy, copy,',
  '  controls, loading/empty/error/success states, keyboard/focus behavior,',
  '  responsive behavior, accessibility, reduced motion, real asset/icon usage,',
  '  design-system fidelity, and browser-observable proof. Use `/content-writer`',
  '  for product-meaningful copy.',
].join('\n');

const lazyItemExpected = [
  '3. **Definition:** Specify layout, type, color, spacing, hierarchy, copy, controls,',
  '   loading/empty/error/success states, keyboard/focus behavior, responsive behavior, accessibility,',
  '   reduced motion, real asset/icon usage, design-system fidelity, and browser-observable proof. Use',
  '   `/content-writer` for product-meaningful copy.',
].join('\n');

const lazyOverAuthored = [
  '9. The first lazy item line deliberately runs well past the one hundred column limit with words and keeps going',
  '  while the continuation stays lazily indented under the marker content column.',
].join('\n');

// A column-zero prose line after an item is not a lazy continuation: the item
// keeps its own single-line block and the line starts a separate paragraph.
const zeroIndentAuthored = [
  '1. one authored item line stays single',
  'prose at column zero must not join the item above it',
].join('\n');

const lazyOverExpected = [
  '9. The first lazy item line deliberately runs well past the one hundred column limit with words and',
  '   keeps going while the continuation stays lazily indented under the marker content column.',
].join('\n');

const quoteAuthored = [
  '> A quoted paragraph authored narrow under the band floor that',
  '> band mode must refill into the greedy max-fill wrap while the',
  '> quote format stays identical on every emitted line.',
  '',
  '> Second quoted paragraph after the separator keeps its own refill.',
].join('\n');

const quoteExpected = [
  '> A quoted paragraph authored narrow under the band floor that band mode must refill into the greedy',
  '> max-fill wrap while the quote format stays identical on every emitted line.',
  '',
  '> Second quoted paragraph after the separator keeps its own refill.',
].join('\n');

describe('band mode: greedy max-fill goldens', () => {
  // Mutation map: restoring the band-floor penalty in lineCost fails every
  // refill golden below; restoring the violation-only band selector fails the
  // s37 and btgScope refills; removing the quote or footnote block builders
  // fails s49 or s51; default mode must leave every authored fixture unchanged.

  test('s43: a below-band numbered item refills with one atom-forced short line', () => {
    const r = reflowText(biomeOrderAuthored, { band: true });
    expect(r.output).toBe(biomeOrderExpected);
    expect(r.output.split('\n')[2]).toBe('   entry, and immediately apply the packet through');
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(biomeOrderAuthored, r.output)).toEqual([]);
    expect(reflowText(biomeOrderAuthored).changed).toBe(false);
  });

  test('s44: an atom-forced in-band list item is a greedy fixed point', () => {
    const r = reflowText(aidpGateAuthored, { band: true });
    expect(r.changed).toBe(false);
    expect(r.output).toBe(aidpGateAuthored);
    expect(r.residuals).toEqual([]);
  });

  test('s45: an atom-forced in-band paragraph is a greedy fixed point', () => {
    const r = reflowText(aidxCloseoutAuthored, { band: true });
    expect(r.changed).toBe(false);
    expect(r.output).toBe(aidxCloseoutAuthored);
    expect(r.residuals).toEqual([]);
  });

  test('s46: a quoted span never splits and the break moves before it', () => {
    const r = reflowText(aidpQuoteAuthored, { band: true });
    expect(r.output).toBe(aidpQuoteExpected);
    expect(r.output).toContain('"how these projects usually work"');
    expect(verifyInvariants(aidpQuoteAuthored, r.output)).toEqual([]);
  });

  test('s47: in-band non-max-fill and below-band scope paragraphs refill greedily', () => {
    const r = reflowText(btgScopeAuthored, { band: true });
    expect(r.output).toBe(btgScopeExpected);
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(btgScopeAuthored, r.output)).toEqual([]);
    expect(reflowText(btgScopeAuthored).changed).toBe(false);
  });

  test('s48: a below-band paragraph refills with its atom-forced first line kept', () => {
    const r = reflowText(eecMapAuthored, { band: true });
    expect(r.output).toBe(eecMapExpected);
    expect(r.output.split('\n')[0]).toBe(eecMapAuthored.split('\n')[0]);
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
  });

  test('s49: quoted prose reflows with the quote format kept on every line', () => {
    const r = reflowText(quoteAuthored, { band: true });
    expect(r.output).toBe(quoteExpected);
    for (const line of r.output.split('\n').filter((l) => l.length > 0)) {
      expect(line.startsWith('> ')).toBe(true);
    }
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(quoteAuthored, r.output)).toEqual([]);
  });

  test('s50: a lazy quote region stays authored in band mode', () => {
    const r = reflowText(lazyAuthored, { band: true });
    expect(r.changed).toBe(false);
    expect(r.output).toBe(lazyAuthored);
  });

  test('s51: footnote definitions reflow with label-aligned continuations', () => {
    const r = reflowText(footAuthored, { band: true });
    expect(r.output).toBe(footExpected);
    const defs = r.output.split('\n').filter((l) => l.startsWith('[^'));
    expect(defs).toHaveLength(2);
    expect(r.output).toContain('\n       to the max-fill wrap.');
    expect(r.output).toContain('\n         now.');
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(footAuthored, r.output)).toEqual([]);
    expect(reflowText(footAuthored).changed).toBe(false);
  });

  test('s52: a footnote label without a separating space stays authored', () => {
    const text = [
      'Intro here.[^1]',
      '',
      '[^1]:narrow content without a space after the label that must stay exactly as authored now.',
    ].join('\n');
    const r = reflowText(text, { band: true });
    expect(r.changed).toBe(false);
    expect(r.output).toBe(text);
  });
});

describe('band mode: lazy continuation goldens', () => {
  // Mutation map: restoring the strict content-column floor in listContRow
  // fails s69 and s71 with an orphaned first line; slicing continuations at
  // the block column instead of their own indent fails both by corrupting the
  // first continuation word.
  test('s69: a lazy item regroups and refills under the content column', () => {
    const r = reflowText(lazyItemAuthored, { band: true });
    expect(r.output).toBe(lazyItemExpected);
    expect(r.output.split('\n')[1].startsWith('   loading/empty')).toBe(true);
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(lazyItemAuthored, r.output)).toEqual([]);
    expect(reflowText(lazyItemAuthored).changed).toBe(false);
  });

  test('s70: an authored lazy item with no over-limit line stays authored', () => {
    const band = reflowText(lazyItemAuthored, { band: true });
    expect(reflowText(band.output).changed).toBe(false);
    expect(reflowText(lazyOverAuthored, { band: true }).residuals).toEqual([]);
    expect(reflowText(zeroIndentAuthored, { band: true }).output).toBe(zeroIndentAuthored);
  });

  test('s71: default mode wraps an over-limit lazy item as one block', () => {
    const r = reflowText(lazyOverAuthored);
    expect(r.changed).toBe(true);
    expect(r.output).toBe(lazyOverExpected);
    expect(r.residuals).toEqual([]);
    expect(r.output.split('\n')[1].startsWith('   keeps')).toBe(true);
    expect(reflowText(r.output).changed).toBe(false);
    expect(verifyInvariants(lazyOverAuthored, r.output)).toEqual([]);
  });
});

describe('band mode: unbreakable-atom goldens', () => {
  // Mutation map: dropping the atomsFit band bypass fails s72 and s73 with an
  // unchanged block; dropping the endsAtUnbreakable exemption fails both the
  // same way; dropping the band-floor guard inside endsAtUnbreakable fails s73
  // with the 84-column line absorbing the 122-column span.
  const contractTokensHead = [
    'The protected command-contract tokens remain `<approved-root>`, `<query>`,',
    '`<absolute-jsonl-request-path-under-os-tempdir>`, `<private-kb-root>`, and',
    '`<knowledge-base-index>`. The canonical command strings remain',
    '`bun <agents-root>/scripts/knowledge-base/files-cli.ts "<approved-root>" "<query>"`,',
    '`bun <agents-root>/scripts/knowledge-base/files-cli.ts inspect "<approved-root>" '
      + '"<absolute-jsonl-request-path-under-os-tempdir>"`,',
    'and `bun <agents-root>/scripts/knowledge-base/index.ts search "<private-kb-root>" '
      + '"<knowledge-base-index>" "<query>"`;',
    'their caller-facing options table is maintained only in `SKILL.md`.',
  ].join('\n');

  const contractTokensBand = [
    'The protected command-contract tokens remain `<approved-root>`, `<query>`,',
    '`<absolute-jsonl-request-path-under-os-tempdir>`, `<private-kb-root>`, and `<knowledge-base-index>`.',
    'The canonical command strings remain',
    '`bun <agents-root>/scripts/knowledge-base/files-cli.ts "<approved-root>" "<query>"`,',
    '`bun <agents-root>/scripts/knowledge-base/files-cli.ts inspect "<approved-root>" '
      + '"<absolute-jsonl-request-path-under-os-tempdir>"`,',
    'and `bun <agents-root>/scripts/knowledge-base/index.ts search "<private-kb-root>" '
      + '"<knowledge-base-index>" "<query>"`;',
    'their caller-facing options table is maintained only in `SKILL.md`.',
  ].join('\n');

  test('s72: band mode refills a block holding unbreakable command atoms', () => {
    const r = reflowText(contractTokensHead, { band: true });
    expect(r.output).toBe(contractTokensBand);
    expect(r.changed).toBe(true);
    expect(r.residuals).toEqual([]);
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(contractTokensHead, r.output)).toEqual([]);
    expect(reflowText(contractTokensHead).changed).toBe(false);
  });

  test('s73: an in-band line never absorbs the unbreakable token after it', () => {
    const head = [
      'word word word word word word word word',
      'word word word word word word word word word',
      `\`${'x'.repeat(120)}\``,
      'tail text.',
    ].join('\n');
    const expected = ['word '.repeat(17).trim(), `\`${'x'.repeat(120)}\``, 'tail text.'].join('\n');
    const r = reflowText(head, { band: true });
    expect(r.output).toBe(expected);
    expect(r.output.split('\n')[0]).toHaveLength(84);
    expect(r.output.split('\n')[1]).toHaveLength(122);
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(head, r.output)).toEqual([]);
  });
});

describe('band mode: line-leading link goldens', () => {
  // Mutation map: dropping the completeLinkStart exemption in breakLegal
  // fails s74 with the pulled-word shape, where the wrap breaks one word
  // early so no line leads with a complete inline link.
  const ownershipHead = [
    'The `quality-engine` owns evaluation state and receipts; Skill Manager owns the',
    'skill contract, resources, references, matrices, repair packet, and final',
    'changed-file/evidence handoff. Read [skill-lifecycle.md](references/skill-lifecycle.md)',
    'for the method, [skill-template.md](references/skill-template.md) for the',
    'shared seven-part contract, [agent-skills-guidance.md](references/agent-skills-guidance.md)',
    'for Agent Skills specification and creation practices, and [index.md](references/index.md)',
    'for the map. Load the Agent Skills guidance for package design, description,',
    'evaluation, script, or specification decisions.',
  ].join('\n');

  const ownershipBand = [
    'The `quality-engine` owns evaluation state and receipts; Skill Manager owns the '
      + 'skill contract,',
    'resources, references, matrices, repair packet, and final changed-file/evidence handoff. Read',
    '[skill-lifecycle.md](references/skill-lifecycle.md) for the method,',
    '[skill-template.md](references/skill-template.md) for the shared seven-part contract,',
    '[agent-skills-guidance.md](references/agent-skills-guidance.md) for Agent Skills '
      + 'specification and',
    'creation practices, and [index.md](references/index.md) for the map. Load the Agent Skills '
      + 'guidance',
    'for package design, description, evaluation, script, or specification decisions.',
  ].join('\n');

  test('s74: a complete inline link may lead a refilled continuation line', () => {
    const r = reflowText(ownershipHead, { band: true });
    expect(r.output).toBe(ownershipBand);
    expect(r.changed).toBe(true);
    expect(r.output.split('\n')[2]).toBe(
      '[skill-lifecycle.md](references/skill-lifecycle.md) for the method,',
    );
    expect(reflowText(r.output, { band: true }).changed).toBe(false);
    expect(verifyInvariants(ownershipHead, r.output)).toEqual([]);
    expect(reflowText(ownershipHead).changed).toBe(false);
  });
  test('s75: a line prefixed with a glued nbsp stays structural and byte-identical', () => {
    const text = [
      'A paragraph long enough to hold its own wrap while the corpus keeps the glued prefix intact '
        + 'here.',
      '&nbsp;<code>{phrase.transliteration.children}</code>',
    ].join('\n');
    const r = reflowText(text);
    expect(r.changed).toBe(false);
    expect(r.output).toBe(text);
  });
});

describe('width measure: visible columns, not raw code points', () => {
  // Mutation map: a raw [...s].length count fails both goldens, so a line the
  // old measure called over the limit (105 code points) is refilled even though
  // its visible width is exactly 100, or a zero-advance mark is charged a column.
  const tibetanTitle = '\u0f56\u0fb1\u0f44\u0f0b\u0f42\u0f72\u0f0b\u0f58\u0f46\u0f7c\u0f0b\u0f54';
  const authoredTibetan = `practice: the Tibetan title, ${tibetanTitle}, joins the rite and the offering into one, and the`;
  const authoredLong = `${authoredTibetan} formula`;

  test('the measure charges no column for a Tibetan combining mark or tsheg', () => {
    expect([...tibetanTitle].length).toBe(12);
    expect(cpLen(tibetanTitle)).toBe(6);
    expect(cpLen('\u0f42\u0f0f\u0f42\u0f0b\u0f0f')).toBe(4);
    expect(cpLen('practice:')).toBe(9);
  });

  test('s76: a line the raw count would flag keeps its authored wrap', () => {
    const exact = reflowText(authoredTibetan);
    expect(exact.changed).toBe(false);
    expect(exact.output).toBe(authoredTibetan);
    expect(exact.residuals).toEqual([]);

    expect(cpLen(authoredTibetan)).toBe(86);
    expect(cpLen(authoredLong)).toBe(94);
    const r = reflowText(authoredLong);
    expect(r.changed).toBe(false);
    expect(r.output).toBe(authoredLong);
    expect(verifyInvariants(authoredLong, r.output)).toEqual([]);
  });
});

describe('owner rule: an over-limit link atom is accepted, never split', () => {
  // Mutation map: the whitespace-only guard in linkAtomOverLimit pins s77's blank
  // boundary; dropping the kind gate in overLimitClass, the width term, or the
  // indent term of linkAtomOverLimit fails s78's controls; removing the
  // link-atom reclassification in bodyKind fails s79's kind and residual
  // assertions, because the line would stay prose, form a paragraph block with
  // a violation, and emit an unbreakable-atom residual instead of being
  // accepted byte-identical.
  const overAtom = `[label](https://example.com/${'a'.repeat(110)})`;
  const fitAtom = '[label](https://example.com/fits-under-the-limit)';
  const indentedAtom = `    [label](https://example.com/${'b'.repeat(68)})`;
  const linkFile = [
    'A short intro paragraph that stays well under the limit here.',
    '',
    overAtom,
    '',
    'A closing paragraph that follows the accepted link line.',
  ].join('\n');

  test('s77: a whitespace-only prose record is never a link atom', () => {
    const rec: LineRec = { indent: 0, kind: 'prose', n: 1, raw: '   ' };
    expect(overLimitClass(rec, WIDTH)).toBe('prose');
    expect(overLimitClass(rec, 1)).toBe('prose');
  });

  test('s78: an over-limit link atom is classified at its own indent and width', () => {
    expect(tokenize(overAtom).atoms).toHaveLength(1);
    expect(cpLen(overAtom)).toBe(139);
    const flat: LineRec = { indent: 0, kind: 'prose', n: 1, raw: overAtom };
    expect(overLimitClass(flat, WIDTH)).toBe('link-atom');
    expect(overLimitClass(flat, 200)).toBe('prose');
    const indented: LineRec = { indent: 4, kind: 'prose', n: 2, raw: indentedAtom };
    expect(cpLen(indentedAtom) - 4).toBe(97);
    expect(overLimitClass(indented, WIDTH)).toBe('link-atom');
    expect(overLimitClass(indented, 102)).toBe('prose');
    const fit: LineRec = { indent: 0, kind: 'prose', n: 3, raw: fitAtom };
    expect(overLimitClass(fit, WIDTH)).toBe('prose');
    const code: LineRec = { indent: 0, kind: 'code', n: 4, raw: overAtom };
    expect(overLimitClass(code, WIDTH)).toBe('code');
  });

  test('s79: an over-limit link line is accepted byte-identical in both modes', () => {
    const recs = classifyFile(linkFile);
    expect(recs.find((r) => r.raw === overAtom)?.kind).toBe('link-atom');
    expect(classifyFile(fitAtom)[0]?.kind).toBe('prose');
    const defaultOptions: ReflowOptions = { ...DEFAULT_OPTIONS };
    const bandOptions: ReflowOptions = { band: true, bandFloor: BAND_FLOOR, width: WIDTH };
    for (const options of [defaultOptions, bandOptions]) {
      const r = reflowText(linkFile, options);
      expect(r.changed).toBe(false);
      expect(r.output).toBe(linkFile);
      expect(r.residuals).toEqual([]);
      expect(residualOverLimitLines(r.output, options)).toEqual([]);
      expect(verifyInvariants(linkFile, r.output)).toEqual([]);
    }
  });
});
