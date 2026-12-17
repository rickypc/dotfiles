import { describe, expect, test } from 'bun:test';
import {
  availableMemory,
  reclaimableBytes,
} from '../../../../scripts/evals/reader/available-memory.js';

const LISTING = [
  'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
  'Pages free:                                   1000.',
  'Pages active:                                 5000.',
  'Pages inactive:                               3000.',
].join('\n');
describe('reclaimableBytes', () => {
  test('adds the free and inactive pages at the listed page size', () => {
    expect(reclaimableBytes(LISTING)).toBe(4000 * 16384);
  });
  test('counts a missing page row as zero', () => {
    expect(reclaimableBytes('(page size of 4096 bytes)\nPages free: 10.')).toBe(10 * 4096);
  });
  test('refuses text that is not a listing', () => {
    expect(reclaimableBytes('no statistics here')).toBeUndefined();
  });
});
describe('availableMemory', () => {
  test('adds the inactive pages on macOS', () => {
    const bytes = availableMemory({
      freeBytes: () => 100,
      platform: 'darwin',
      vmStat: () => LISTING,
    });
    expect(bytes).toBe(4000 * 16384);
  });
  test('never reports less than the plain free figure', () => {
    const bytes = availableMemory({
      freeBytes: () => 1e12,
      platform: 'darwin',
      vmStat: () => LISTING,
    });
    expect(bytes).toBe(1e12);
  });
  test('uses the plain free figure off macOS', () => {
    const bytes = availableMemory({
      freeBytes: () => 123,
      platform: 'linux',
      vmStat: () => LISTING,
    });
    expect(bytes).toBe(123);
  });
  test('uses the plain free figure when the listing is unreadable', () => {
    expect(
      availableMemory({ freeBytes: () => 7, platform: 'darwin', vmStat: () => 'garbage' }),
    ).toBe(7);
  });
  test('uses the plain free figure when vm_stat fails', () => {
    const failing = () => {
      throw new Error('missing');
    };
    expect(availableMemory({ freeBytes: () => 9, platform: 'darwin', vmStat: failing })).toBe(9);
  });
  test('reads the live system by default', () => {
    expect(availableMemory()).toBeGreaterThan(0);
  });
});
