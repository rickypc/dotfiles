interface EvidenceContext {
  readonly vars: EvidenceVars;
}

/**
 * scripts/evals/evidence-provider.ts - the promptfoo provider for the deterministic eval lane.
 *
 * Promptfoo loads this module in Node, instantiates its default export with `new`, and calls
 * `callApi` once per test case. The provider is deliberately self-contained - no imports from
 * `<agents-root>`, because promptfoo's TypeScript loader resolves a provider module against its own
 * runtime - and it performs no I/O: the `scripts/evals` compile step has already read the evidence
 * bundle into the test variables, so the provider only echoes it back as the provider output the
 * assertions run against.
 *
 * The echoed value is exactly the string the quality engine searches: the whitespace-normalized
 * source text, a newline, then the whitespace-normalized linked evidence text.
 */

interface EvidenceProviderObject {
  readonly callApi: (prompt: string, context: EvidenceContext) => Promise<{ output: string }>;
  readonly id: () => string;
}

interface EvidenceVars {
  readonly evidence?: unknown;
}

const providerObject = (): EvidenceProviderObject => ({
  callApi: async (_prompt: string, context: EvidenceContext): Promise<{ output: string }> => ({
    output: typeof context.vars.evidence === 'string' ? context.vars.evidence : '',
  }),
  id: (): string => 'agents-evidence',
});

// Promptfoo instantiates the default export, and the provider holds no per-instance state, so a
// constructor function returning the provider object is the whole contract. A class here would only
// carry methods that never read instance state, which Biome's useThisInClassMethods rejects.
export default function EvidenceProvider(): EvidenceProviderObject {
  return providerObject();
}
