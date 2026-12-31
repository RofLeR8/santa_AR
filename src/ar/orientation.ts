import * as THREE from 'three';

/**
 * Converts W3C deviceorientation angles (degrees) into a camera quaternion.
 * Matches the classic DeviceOrientationControls math: the phone's back camera
 * looks along -Z of the returned frame when the device is held upright.
 */
export function deviceOrientationToQuaternion(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg: number,
  target = new THREE.Quaternion(),
): THREE.Quaternion {
  const deg2rad = Math.PI / 180;
  const alpha = alphaDeg * deg2rad;
  const beta = betaDeg * deg2rad;
  const gamma = gammaDeg * deg2rad;
  const orient = screenAngleDeg * deg2rad;

  const euler = new THREE.Euler(beta, alpha, -gamma, 'YXZ');
  target.setFromEuler(euler);
  // Rotate -90° around X: camera looks out through the back of the phone.
  target.multiply(_q1);
  // Compensate for landscape / reverse portrait screen orientation.
  target.multiply(_q0.setFromAxisAngle(_zee, -orient));
  return target;
}

const _zee = new THREE.Vector3(0, 0, 1);
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));

export interface DeviceOrientationSample {
  alpha: number;
  beta: number;
  gamma: number;
}

/** Validates raw sensor values; missing compass alpha falls back to 0. */
export function normalizeOrientationSample(
  alpha: number | null | undefined,
  beta: number | null | undefined,
  gamma: number | null | undefined,
): DeviceOrientationSample | null {
  if (typeof beta !== 'number' || typeof gamma !== 'number') return null;
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return null;
  const safeAlpha = typeof alpha === 'number' && Number.isFinite(alpha) ? alpha : 0;
  return { alpha: safeAlpha, beta, gamma };
}

export function getScreenAngle(): number {
  if (typeof window === 'undefined') return 0;
  const orientation = window.screen?.orientation;
  if (orientation && typeof orientation.angle === 'number') return orientation.angle;
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

export interface OrientationPermissionResult {
  granted: boolean;
  reason?: 'unsupported' | 'denied' | 'error';
}

type DeviceOrientationEventWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

/**
 * iOS 13+ requires an explicit, user-gesture-bound permission request for motion
 * sensors. On Android and desktop the event is available without a prompt.
 */
export async function requestOrientationAccess(): Promise<OrientationPermissionResult> {
  if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
    return { granted: false, reason: 'unsupported' };
  }
  const ctor = DeviceOrientationEvent as DeviceOrientationEventWithPermission;
  if (typeof ctor.requestPermission !== 'function') {
    return { granted: true };
  }
  try {
    const result = await ctor.requestPermission();
    return { granted: result === 'granted', reason: result === 'granted' ? undefined : 'denied' };
  } catch {
    return { granted: false, reason: 'error' };
  }
}
