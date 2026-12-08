// Four layers; the first two own their KV rows: 256 + 512 values, K and V, four bytes each.
export const MODEL_CONFIG = JSON.stringify({
  global_head_dim: 512,
  head_dim: 256,
  layer_types: ['sliding_attention', 'full_attention', 'sliding_attention', 'full_attention'],
  num_hidden_layers: 4,
  num_key_value_heads: 1,
  num_kv_shared_layers: 2,
});

export const fakeTokenizer = () => ({
  Tokenizer: function Tokenizer() {
    return { encode: (text: string) => ({ ids: text.split(' ') }) };
  },
});

// Serves the model config for any snapshot path and defers every other path to `read`.
export const withConfig =
  (read: (target: string) => string) =>
  async (target: string): Promise<string> =>
    target.endsWith('/config.json') ? MODEL_CONFIG : read(target);
