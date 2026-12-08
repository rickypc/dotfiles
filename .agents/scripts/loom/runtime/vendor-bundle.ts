import path from 'node:path';

// Vendored runtime-bundle identity constants live in their own module so asset-integrity tests can
// import them without crossing test suites that mock the main reader module.
export const VENDORED_BUNDLE_SHA256 =
  // biome-ignore lint/security/noSecrets: a public content hash, not a secret
  '12fe95ea0c606d8aee70337f472289c17feb098f966de6a4c0a9f4da9f63f40a';
export const VENDORED_BUNDLE_PATH = path.join('vendor', 'gemma-4-e2b', 'gemma-4-e2b.js.gz');
// Fixed by the sha-pinned vendored bundle; renaming it would break the pin.
export const KV_CAPACITY_GLOBAL = '__weakReaderKvCapacity';
