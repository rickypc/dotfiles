interface TokenizerState {
  readonly current: string;
  readonly quoted: boolean;
  readonly tokens: readonly string[];
}

/** Applies one character to the tokenizer state: quotes toggle, spaces close the open token. */
const tokenizerStep = (state: TokenizerState, character: string): TokenizerState => {
  if (character === '"') {
    return { ...state, quoted: !state.quoted };
  }
  if (character === ' ' && !state.quoted) {
    return { ...state, current: '', tokens: [...state.tokens, state.current] };
  }
  return { ...state, current: `${state.current}${character}` };
};

export const tokenizeBackendRow = (line: string): readonly string[] => {
  let state: TokenizerState = { current: '', quoted: false, tokens: [] };
  for (const character of line.trim()) {
    state = tokenizerStep(state, character);
  }
  return [...state.tokens, state.current].filter((token) => token !== '');
};
