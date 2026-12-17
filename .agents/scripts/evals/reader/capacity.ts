// Node-safe sizing: the promptfoo provider loads this module under Node, so it imports nothing.
export const MAX_CONTEXT_TOKENS = 131072;
export const MIN_CONTEXT_TOKENS = 8192;
export const MEMORY_TARGET_FRACTION = 0.25;
// The running tasks may hold this share of the free bytes together; the rest stays as headroom.
export const ADMISSION_FRACTION = 0.75;
const CHARACTERS_PER_TOKEN = 2.5;
const OUTPUT_ALLOWANCE_TOKENS = 512;
const CAPACITY_STEP_TOKENS = 1024;
/** The KV capacity one document needs: its characters as tokens plus an output allowance, stepped. */
export const capacityForCharacters = (characters: number): number => {
  const tokens = Math.ceil(characters / CHARACTERS_PER_TOKEN) + OUTPUT_ALLOWANCE_TOKENS;
  return Math.min(
    MAX_CONTEXT_TOKENS,
    Math.max(MIN_CONTEXT_TOKENS, Math.ceil(tokens / CAPACITY_STEP_TOKENS) * CAPACITY_STEP_TOKENS),
  );
};
