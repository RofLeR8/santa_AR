/** Shared product constants and tunable timings. */

export const SANTA_SOURCE_HEIGHT = 1.8;
export const SANTA_HEIGHT_DEFAULT = 1.8;
export const SANTA_HEIGHT_MIN = 1.7;
export const SANTA_HEIGHT_MAX = 1.9;
export const SANTA_HEIGHT_STEP = 0.05;

/** Approximate height of a phone held in a hand, in metres. */
export const CAMERA_HEIGHT = 1.4;
/** Camera pitch used when no physical device orientation is available. */
export const DEFAULT_PITCH_DEG = -16.5;
export const DEFAULT_YAW_DEG = 0;

export const RETICLE_MIN_DISTANCE = 1.7;
export const RETICLE_MAX_DISTANCE = 6.8;
export const SANTA_MIN_DISTANCE = 1.8;

export interface ARTimings {
  /** How long Santa scratches his beard before glancing up. */
  beardMs: number;
  /** How long Santa lays gifts out of his sack. */
  giftsMs: number;
  /** How long Santa conjures a tiny snowfall onto his palm. */
  snowMs: number;
  /** How long Santa raises his gaze and scans the room (camera can be noticed). */
  lookMs: number;
  /** How long the startled pose lasts before he snaps his fingers. */
  startledMs: number;
  /** Total casting beat: finger snap + snow vortex + disappearance. */
  castMs: number;
}

export const DEFAULT_TIMINGS: ARTimings = {
  beardMs: 6500,
  giftsMs: 9000,
  snowMs: 7500,
  lookMs: 2400,
  startledMs: 1300,
  castMs: 3600,
};

/** Delay from the start of the casting phase until the finger snap. */
export const SNAP_LEAD_MS = 620;
export const SNAP_LEAD_SECONDS = SNAP_LEAD_MS / 1000;

declare global {
  interface Window {
    /** Test-only override, injected by Playwright via addInitScript. */
    __SANTA_AR_TIMINGS__?: Partial<ARTimings>;
  }
}

export function resolveTimings(override?: Partial<ARTimings> | null): ARTimings {
  const injected =
    typeof window !== 'undefined' ? window.__SANTA_AR_TIMINGS__ : undefined;
  const merged = { ...DEFAULT_TIMINGS, ...(injected ?? {}), ...(override ?? {}) };
  return {
    beardMs: Math.max(500, merged.beardMs),
    giftsMs: Math.max(600, merged.giftsMs),
    snowMs: Math.max(500, merged.snowMs),
    lookMs: Math.max(300, merged.lookMs),
    startledMs: Math.max(120, merged.startledMs),
    castMs: Math.max(1400, merged.castMs),
  };
}

export type ExperienceMode = 'auto' | 'fallback' | 'demo';

export function resolveRequestedMode(search: string): ExperienceMode {
  const mode = new URLSearchParams(search).get('mode');
  if (mode === 'fallback' || mode === 'camera') return 'fallback';
  if (mode === 'demo') return 'demo';
  return 'auto';
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatHeight(height: number): string {
  return `${height.toFixed(2).replace('.', ',')} м`;
}
