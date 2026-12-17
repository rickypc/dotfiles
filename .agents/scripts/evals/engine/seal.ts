/**
 * The one hash and seal module of the quality engine.
 *
 * Every receipt, ledger row, and packet fingerprint in the engine is a sha256 over canonical JSON,
 * so one helper owns the hash and one function owns the seal: keys are sorted at every depth, which
 * keeps the stored file lint-clean and makes the seal independent of object construction order.
 */

import { createHash } from 'node:crypto';

export type Sha256 = (text: string) => string;

export const sha256Hex: Sha256 = (text) => createHash('sha256').update(text).digest('hex');
