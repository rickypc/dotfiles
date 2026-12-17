import type {
  KnowledgeBaseCondensedEnvelope,
  KnowledgeBaseEnvelope,
  KnowledgeBaseResult,
} from './envelope.js';

/** One result as plain text; a detail with several lines (a file read) follows on indented lines. */
const resultLines = (result: KnowledgeBaseResult, index: number): readonly string[] => {
  const head = `${index + 1}. ${result.name ?? result.kind} | ${result.location ?? '-'}`;
  const detail = result.detail ?? '';
  return detail.includes('\n')
    ? [head, ...detail.split('\n').map((line) => `  ${line}`)]
    : [detail === '' ? head : `${head} | ${detail}`];
};
/**
 * The default answer: status, numbered results, caveats and the suggested next step as plain lines.
 * It carries the same facts as the JSON envelope, which stays available with `--format json`.
 */
export const renderPlain = (
  envelope: KnowledgeBaseCondensedEnvelope | KnowledgeBaseEnvelope,
): string =>
  [
    `status: ${envelope.status} (${envelope.source} via ${envelope.transport})`,
    ...(envelope.results.length === 0
      ? ['results: none']
      : ['results:', ...envelope.results.flatMap(resultLines)]),
    ...(envelope.reliability.caveats.length === 0
      ? []
      : ['caveats:', ...envelope.reliability.caveats.map((caveat) => `- ${caveat}`)]),
    ...(envelope.next.length === 0 ? [] : [`next: ${envelope.next.join('; ')}`]),
  ].join('\n');
