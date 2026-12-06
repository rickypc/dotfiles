import { BAND_FLOOR, type ReflowOptions, WIDTH } from './index.js';

/**
 * Band-mode options: the corpus standard every receipted document must satisfy. Band mode refills
 * every reflowable block with the greedy max-fill objective, so an already canonical block re-emits
 * its own lines and stays byte-identical while a block wrapped short of the band is a rejection.
 *
 * Shared by `scripts/objective-reader/preflight.ts`, which validates without writing, and any
 * consumer that reflows to this standard.
 */
export const BAND_OPTIONS: ReflowOptions = { band: true, bandFloor: BAND_FLOOR, width: WIDTH };
