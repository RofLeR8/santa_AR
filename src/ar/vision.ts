import * as THREE from 'three';

/**
 * Game rule for "the camera got into Santa's field of view".
 *
 * Santa only notices the camera when both halves of the eye contact line up:
 *  1. the viewer camera (the phone) is physically inside the cone of his gaze
 *     (horizontal and vertical limits relative to where his head is looking);
 *  2. the camera itself is pointed back at Santa, so the lens is actually
 *     facing him rather than filming the wall behind.
 *
 * While Santa is busy with his activities his head is tilted down or turned
 * toward his hands, so the camera stays outside the cone. When he raises his
 * gaze ("look" beat), an aimed camera falls into the cone immediately and he
 * snaps his fingers.
 */
export interface SantaVisionConfig {
  /** Horizontal half-angle of Santa's field of view (radians). */
  horizontalHalfAngle: number;
  /** Vertical half-angle of Santa's field of view (radians). */
  verticalHalfAngle: number;
  /** Santa cannot make out a camera closer than this (metres). */
  minDistance: number;
  /** Santa cannot make out a camera farther than this (metres). */
  maxDistance: number;
  /** Circular half-angle around the camera's optical axis that counts as "aimed at Santa". */
  aimHalfAngle: number;
}

const DEG2RAD = Math.PI / 180;

export const SANTA_VISION: SantaVisionConfig = {
  horizontalHalfAngle: 28 * DEG2RAD,
  verticalHalfAngle: 19 * DEG2RAD,
  minDistance: 0.25,
  maxDistance: 10,
  aimHalfAngle: 36 * DEG2RAD,
};

export interface VisionSample {
  /** World position of Santa's eyes / head. */
  santaEye: THREE.Vector3;
  /** Normalised world direction Santa is looking along. */
  santaForward: THREE.Vector3;
  /** World point on Santa the camera lens should be pointed at (his face). */
  santaTarget: THREE.Vector3;
  /** World position of the viewer camera (the phone). */
  cameraPosition: THREE.Vector3;
  /** Normalised optical-axis direction of the viewer camera. */
  cameraForward: THREE.Vector3;
}

/** Builds a gaze direction from a yaw (0 = looking at +Z) and pitch (positive = up). */
export function gazeForwardFromAngles(
  yaw: number,
  pitch: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const cosPitch = Math.cos(pitch);
  return out.set(Math.sin(yaw) * cosPitch, Math.sin(pitch), Math.cos(yaw) * cosPitch);
}

/** Returns true when the viewer camera is inside Santa's field of view and aimed at him. */
export function isCameraInSantaFieldOfView(
  sample: VisionSample,
  config: SantaVisionConfig = SANTA_VISION,
): boolean {
  const { santaEye, santaForward, santaTarget, cameraPosition, cameraForward } = sample;

  const dx = cameraPosition.x - santaEye.x;
  const dz = cameraPosition.z - santaEye.z;
  const horizontalDistance = Math.hypot(dx, dz);
  const distance = Math.hypot(horizontalDistance, cameraPosition.y - santaEye.y);
  if (distance < config.minDistance || distance > config.maxDistance) return false;
  if (horizontalDistance < 1e-4) return false;

  const forwardLength = santaForward.length();
  if (forwardLength < 1e-4) return false;
  const fx = santaForward.x / forwardLength;
  const fy = santaForward.y / forwardLength;
  const fz = santaForward.z / forwardLength;
  const forwardHorizontal = Math.hypot(fx, fz);
  if (forwardHorizontal < 1e-4) return false;

  // 1. Horizontal: is the camera within the left/right half-angle of his gaze?
  const cosHorizontal =
    (fx * dx + fz * dz) / (forwardHorizontal * horizontalDistance);
  if (cosHorizontal < Math.cos(config.horizontalHalfAngle)) return false;

  // 2. Vertical: compare the camera's elevation with the pitch of his gaze.
  const gazePitch = Math.atan2(fy, forwardHorizontal);
  const cameraElevation = Math.atan2(cameraPosition.y - santaEye.y, horizontalDistance);
  if (Math.abs(cameraElevation - gazePitch) > config.verticalHalfAngle) return false;

  // 3. Eye contact: the camera lens has to be pointed back at Santa.
  const toTargetX = santaTarget.x - cameraPosition.x;
  const toTargetY = santaTarget.y - cameraPosition.y;
  const toTargetZ = santaTarget.z - cameraPosition.z;
  const toTargetLength = Math.hypot(toTargetX, toTargetY, toTargetZ);
  if (toTargetLength < 1e-4) return false;
  const cameraLength = cameraForward.length();
  if (cameraLength < 1e-4) return false;
  const aimCos =
    (cameraForward.x * toTargetX +
      cameraForward.y * toTargetY +
      cameraForward.z * toTargetZ) /
    (cameraLength * toTargetLength);
  return aimCos >= Math.cos(config.aimHalfAngle);
}
