import { describe, expect, test } from 'bun:test';
import type { KnowledgeBaseEnvelope } from '../../../utils/knowledge-base/envelope.js';
import { renderPlain } from '../../../utils/knowledge-base/plain.js';

const envelope = (overrides: Partial<KnowledgeBaseEnvelope> = {}): KnowledgeBaseEnvelope => ({
  attempts: [],
  found: true,
  next: [],
  ok: true,
  query: { index: null, input: ['q'], root: '/root' },
  reliability: {
    backend: null,
    caveats: [],
    fallbackReason: null,
    indexedAt: null,
    note: 'n',
    refreshed: false,
  },
  results: [],
  source: 'graph',
  status: 'found',
  transport: 'mcp',
  verb: 'search',
  ...overrides,
});
describe('renderPlain', () => {
  test('lists numbered results with name, location and detail, then caveats and next', () => {
    const text = renderPlain(
      envelope({
        next: ['read <root> <name>', 'search again'],
        reliability: { ...envelope().reliability, caveats: ['snapshot may differ'] },
        results: [
          { detail: 'rank -1', kind: 'symbol', location: 'a.ts:1-2', name: 'a.fn' },
          { detail: null, kind: 'file', location: null, name: null },
        ],
      }),
    );
    expect(text).toBe(
      [
        'status: found (graph via mcp)',
        'results:',
        '1. a.fn | a.ts:1-2 | rank -1',
        '2. file | -',
        'caveats:',
        '- snapshot may differ',
        'next: read <root> <name>; search again',
      ].join('\n'),
    );
  });
  test('says none for an empty answer and omits empty caveats and next', () => {
    expect(renderPlain(envelope({ found: false, status: 'empty', transport: 'none' }))).toBe(
      'status: empty (graph via none)\nresults: none',
    );
  });
  test('indents a multi-line detail under its result head', () => {
    const text = renderPlain(
      envelope({
        results: [{ detail: '1|a\n2|b', kind: 'text', location: '/root/f.md', name: null }],
        source: 'file',
        verb: 'read',
      }),
    );
    expect(text).toBe('status: found (file via mcp)\nresults:\n1. text | /root/f.md\n  1|a\n  2|b');
  });
});
