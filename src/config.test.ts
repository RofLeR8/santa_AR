import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TIMINGS,
  SANTA_HEIGHT_DEFAULT,
  SANTA_HEIGHT_MAX,
  SANTA_HEIGHT_MIN,
  SANTA_HEIGHT_STEP,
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
    expect(DEFAULT_TIMINGS.noticeMaxMs).toBeGreaterThan(DEFAULT_TIMINGS.noticeMinMs);
  });

  it('clamps injected timings to safe lower bounds', () => {
    vi.stubGlobal('window', {
      __SANTA_AR_TIMINGS__: { noticeMinMs: 10, noticeMaxMs: 5, startledMs: 0, fleeMs: -100 },
    });
    expect(resolveTimings()).toEqual({
      noticeMinMs: 150,
      noticeMaxMs: 150,
      startledMs: 120,
      fleeMs: 150,
    });
  });

  it('lets explicit overrides win over injected test timings', () => {
    vi.stubGlobal('window', {
      __SANTA_AR_TIMINGS__: { noticeMinMs: 1000, noticeMaxMs: 1200, startledMs: 700, fleeMs: 900 },
    });
    const timings = resolveTimings({ noticeMinMs: 2000, fled: 1 } as never);
    expect(timings.noticeMinMs).toBe(2000);
    // noticeMaxMs follows the raised noticeMinMs so the window never inverts.
    expect(timings.noticeMaxMs).toBe(2000);
    expect(timings.startledMs).toBe(700);
    expect(timings.fleeMs).toBe(900);
  });

  it('keeps a valid injected window intact', () => {
    vi.stubGlobal('window', {
      __SANTA_AR_TIMINGS__: { noticeMinMs: 1400, noticeMaxMs: 1600, startledMs: 700, fleeMs: 900 },
    });
    expect(resolveTimings()).toEqual({
      noticeMinMs: 1400,
      noticeMaxMs: 1600,
      startledMs: 700,
      fleeMs: 900,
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
