import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TIMINGS,
  SANTA_HEIGHT_DEFAULT,
  SANTA_HEIGHT_MAX,
  SANTA_HEIGHT_MIN,
  SANTA_HEIGHT_STEP,
  SNAP_LEAD_MS,
  clamp,
  formatHeight,
  resolveRequestedMode,
  resolveTimings,
} from './config';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveTimings', () => {
  it('returns the default timings when nothing is injected', () => {
    expect(resolveTimings()).toEqual(DEFAULT_TIMINGS);
    expect(resolveTimings(null)).toEqual(DEFAULT_TIMINGS);
    expect(DEFAULT_TIMINGS.lookMs).toBeGreaterThan(0);
  });

  it('keeps the finger snap inside the casting beat', () => {
    expect(SNAP_LEAD_MS).toBeGreaterThan(300);
    expect(DEFAULT_TIMINGS.castMs).toBeGreaterThan(SNAP_LEAD_MS);
  });

  it('clamps injected timings to safe lower bounds', () => {
    vi.stubGlobal('window', {
      __SANTA_AR_TIMINGS__: {
        beardMs: 10,
        giftsMs: -5,
        snowMs: 0,
        lookMs: 20,
        startledMs: 0,
        castMs: -100,
      },
    });
    expect(resolveTimings()).toEqual({
      beardMs: 500,
      giftsMs: 600,
      snowMs: 500,
      lookMs: 300,
      startledMs: 120,
      castMs: 1400,
    });
  });

  it('lets explicit overrides win over injected test timings', () => {
    vi.stubGlobal('window', {
      __SANTA_AR_TIMINGS__: {
        beardMs: 1000,
        giftsMs: 1200,
        snowMs: 1100,
        lookMs: 700,
        startledMs: 700,
        castMs: 2000,
      },
    });
    const timings = resolveTimings({ beardMs: 2000, fled: 1 } as never);
    expect(timings.beardMs).toBe(2000);
    expect(timings.giftsMs).toBe(1200);
    expect(timings.snowMs).toBe(1100);
    expect(timings.lookMs).toBe(700);
    expect(timings.startledMs).toBe(700);
    expect(timings.castMs).toBe(2000);
  });

  it('keeps valid injected timings intact', () => {
    vi.stubGlobal('window', {
      __SANTA_AR_TIMINGS__: {
        beardMs: 1400,
        giftsMs: 1600,
        snowMs: 1500,
        lookMs: 900,
        startledMs: 700,
        castMs: 2200,
      },
    });
    expect(resolveTimings()).toEqual({
      beardMs: 1400,
      giftsMs: 1600,
      snowMs: 1500,
      lookMs: 900,
      startledMs: 700,
      castMs: 2200,
    });
  });
});

describe('resolveRequestedMode', () => {
  it('maps query strings to experience modes', () => {
    expect(resolveRequestedMode('')).toBe('auto');
    expect(resolveRequestedMode('?mode=demo')).toBe('demo');
    expect(resolveRequestedMode('?foo=1&mode=demo')).toBe('demo');
    expect(resolveRequestedMode('?mode=fallback')).toBe('fallback');
    expect(resolveRequestedMode('?mode=camera')).toBe('fallback');
    expect(resolveRequestedMode('?mode=auto')).toBe('auto');
    expect(resolveRequestedMode('?mode=unknown')).toBe('auto');
    expect(resolveRequestedMode('?mode=DEMO')).toBe('auto');
  });
});

describe('shared helpers', () => {
  it('clamps numbers inclusively', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
  });

  it('formats heights with a Russian decimal comma', () => {
    expect(formatHeight(1.8)).toBe('1,80 м');
    expect(formatHeight(1.75)).toBe('1,75 м');
    expect(formatHeight(1.7)).toBe('1,70 м');
    expect(formatHeight(1.9)).toBe('1,90 м');
  });

  it('keeps the configured height range physically plausible', () => {
    expect(SANTA_HEIGHT_MIN).toBe(1.7);
    expect(SANTA_HEIGHT_MAX).toBe(1.9);
    expect(SANTA_HEIGHT_DEFAULT).toBeGreaterThanOrEqual(SANTA_HEIGHT_MIN);
    expect(SANTA_HEIGHT_DEFAULT).toBeLessThanOrEqual(SANTA_HEIGHT_MAX);
    expect((SANTA_HEIGHT_MAX - SANTA_HEIGHT_MIN) / SANTA_HEIGHT_STEP).toBeCloseTo(4, 10);
  });
});
