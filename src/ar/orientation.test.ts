import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deviceOrientationToQuaternion,
  getScreenAngle,
  normalizeOrientationSample,
  requestOrientationAccess,
} from './orientation';

function forwardOf(quaternion: THREE.Quaternion): THREE.Vector3 {
  return new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);
}

function upOf(quaternion: THREE.Quaternion): THREE.Vector3 {
  return new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('normalizeOrientationSample', () => {
  it('accepts complete finite samples', () => {
    expect(normalizeOrientationSample(10, 80, -5)).toEqual({ alpha: 10, beta: 80, gamma: -5 });
    expect(normalizeOrientationSample(undefined, 0, 0)).toEqual({ alpha: 0, beta: 0, gamma: 0 });
  });

  it('falls back to zero when the compass is missing or invalid', () => {
    expect(normalizeOrientationSample(null, 45, 10)).toEqual({ alpha: 0, beta: 45, gamma: 10 });
    expect(normalizeOrientationSample(Number.NaN, 45, 10)).toEqual({ alpha: 0, beta: 45, gamma: 10 });
    expect(normalizeOrientationSample(Number.POSITIVE_INFINITY, 45, 10)).toEqual({
      alpha: 0,
      beta: 45,
      gamma: 10,
    });
  });

  it('rejects samples without usable beta or gamma', () => {
    expect(normalizeOrientationSample(10, null, 5)).toBeNull();
    expect(normalizeOrientationSample(10, undefined, 5)).toBeNull();
    expect(normalizeOrientationSample(10, 45, null)).toBeNull();
    expect(normalizeOrientationSample(10, Number.NaN, 5)).toBeNull();
    expect(normalizeOrientationSample(10, 45, Number.NEGATIVE_INFINITY)).toBeNull();
  });
});

describe('deviceOrientationToQuaternion', () => {
  it('looks straight through the back camera when the phone is upright', () => {
    const q = deviceOrientationToQuaternion(0, 90, 0, 0);
    const forward = forwardOf(q);
    expect(forward.x).toBeCloseTo(0, 6);
    expect(forward.y).toBeCloseTo(0, 6);
    expect(forward.z).toBeCloseTo(-1, 6);

    const up = upOf(q);
    expect(up.x).toBeCloseTo(0, 6);
    expect(up.y).toBeCloseTo(1, 6);
    expect(up.z).toBeCloseTo(0, 6);
  });

  it('tilts downward when beta decreases below 90°', () => {
    const forward = forwardOf(deviceOrientationToQuaternion(0, 60, 0, 0));
    expect(forward.x).toBeCloseTo(0, 6);
    expect(forward.y).toBeCloseTo(-0.5, 6);
    expect(forward.z).toBeCloseTo(-Math.sqrt(3) / 2, 6);
  });

  it('rotates the view with the compass alpha', () => {
    const forward = forwardOf(deviceOrientationToQuaternion(90, 90, 0, 0));
    expect(forward.x).toBeCloseTo(-1, 6);
    expect(forward.y).toBeCloseTo(0, 6);
    expect(forward.z).toBeCloseTo(0, 6);
  });

  it('applies gamma roll to the view direction', () => {
    const forward = forwardOf(deviceOrientationToQuaternion(0, 90, 30, 0));
    // Rolling the upright phone moves the view sideways by the roll angle.
    expect(Math.abs(forward.x)).toBeCloseTo(0.5, 5);
    expect(forward.y).toBeCloseTo(0, 5);
    expect(forward.z).toBeCloseTo(-Math.sqrt(3) / 2, 5);
  });

  it('compensates for landscape screen orientation', () => {
    const upright = deviceOrientationToQuaternion(0, 90, 0, 0);
    const landscape = deviceOrientationToQuaternion(0, 90, 0, 90);
    // The optical axis is unchanged; the "up" vector rolls by 90°.
    expect(forwardOf(landscape).z).toBeCloseTo(forwardOf(upright).z, 6);
    const up = upOf(landscape);
    expect(up.x).toBeCloseTo(1, 6);
    expect(up.y).toBeCloseTo(0, 6);
    expect(up.z).toBeCloseTo(0, 6);
  });

  it('writes into and returns the provided target quaternion', () => {
    const target = new THREE.Quaternion();
    const result = deviceOrientationToQuaternion(15, 85, 3, 0, target);
    expect(result).toBe(target);
    expect(target.length()).toBeCloseTo(1, 6);
  });
});

describe('getScreenAngle', () => {
  it('returns 0 outside a browser', () => {
    expect(getScreenAngle()).toBe(0);
  });

  it('prefers the modern Screen Orientation API', () => {
    vi.stubGlobal('window', { screen: { orientation: { angle: 90 } }, orientation: 270 });
    expect(getScreenAngle()).toBe(90);
  });

  it('falls back to the legacy window.orientation value', () => {
    vi.stubGlobal('window', { screen: {}, orientation: 270 });
    expect(getScreenAngle()).toBe(270);
    vi.stubGlobal('window', {});
    expect(getScreenAngle()).toBe(0);
  });
});

describe('requestOrientationAccess', () => {
  it('reports unsupported outside a browser or without the event API', async () => {
    await expect(requestOrientationAccess()).resolves.toEqual({
      granted: false,
      reason: 'unsupported',
    });
    vi.stubGlobal('window', {});
    await expect(requestOrientationAccess()).resolves.toEqual({
      granted: false,
      reason: 'unsupported',
    });
  });

  it('grants access without a prompt when requestPermission is absent (Android/desktop)', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('DeviceOrientationEvent', class DeviceOrientationEvent {});
    await expect(requestOrientationAccess()).resolves.toEqual({ granted: true });
  });

  it('forwards the iOS permission prompt result', async () => {
    vi.stubGlobal('window', {});
    const requestPermission = vi.fn(async () => 'granted' as const);
    vi.stubGlobal('DeviceOrientationEvent', Object.assign(class {}, { requestPermission }));
    await expect(requestOrientationAccess()).resolves.toEqual({ granted: true });
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it('reports a denied prompt', async () => {
    vi.stubGlobal('window', {});
    const requestPermission = vi.fn(async () => 'denied' as const);
    vi.stubGlobal('DeviceOrientationEvent', Object.assign(class {}, { requestPermission }));
    await expect(requestOrientationAccess()).resolves.toEqual({ granted: false, reason: 'denied' });
  });

  it('reports thrown prompt errors without rejecting', async () => {
    vi.stubGlobal('window', {});
    const requestPermission = vi.fn(async () => {
      throw new Error('Requires a user gesture');
    });
    vi.stubGlobal('DeviceOrientationEvent', Object.assign(class {}, { requestPermission }));
    await expect(requestOrientationAccess()).resolves.toEqual({ granted: false, reason: 'error' });
  });
});
