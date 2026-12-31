import * as THREE from 'three';
import {
  CAMERA_HEIGHT,
  RETICLE_MAX_DISTANCE,
  RETICLE_MIN_DISTANCE,
  SANTA_HEIGHT_MAX,
} from '../config';

export interface CameraFovInput {
  videoWidth: number;
  videoHeight: number;
  viewWidth: number;
  viewHeight: number;
  /** Approximate field of view along the longer side of the native video frame. */
  longFovDeg?: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * The camera preview is drawn with `object-fit: cover`, so on a portrait phone a
 * landscape video is cropped horizontally. This computes the vertical FOV that
 * matches the actually visible part of the video. Keeps the WebGL layer in the
 * same perspective as the real camera feed.
 */
export function computeCoverVerticalFov({
  videoWidth,
  videoHeight,
  viewWidth,
  viewHeight,
  longFovDeg = 64,
}: CameraFovInput): number {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    !Number.isFinite(viewWidth) ||
    !Number.isFinite(viewHeight) ||
    videoWidth <= 0 ||
    videoHeight <= 0 ||
    viewWidth <= 0 ||
    viewHeight <= 0
  ) {
    return 52;
  }

  const longSide = Math.max(videoWidth, videoHeight);
  const shortSide = Math.min(videoWidth, videoHeight);
  const shortFov =
    2 * Math.atan(Math.tan((longFovDeg * DEG2RAD) / 2) * (shortSide / longSide));

  const fullHorizontalFov = videoWidth >= videoHeight ? longFovDeg * DEG2RAD : shortFov;
  const fullVerticalFov = videoWidth >= videoHeight ? shortFov : longFovDeg * DEG2RAD;

  const coverScale = Math.max(viewWidth / videoWidth, viewHeight / videoHeight);
  const displayedWidth = videoWidth * coverScale;
  const displayedHeight = videoHeight * coverScale;
  const visibleFractionX = Math.min(1, viewWidth / displayedWidth);
  const visibleFractionY = Math.min(1, viewHeight / displayedHeight);

  const visibleHorizontalFov =
    2 * Math.atan(Math.tan(fullHorizontalFov / 2) * visibleFractionX);
  const visibleVerticalFov =
    2 * Math.atan(Math.tan(fullVerticalFov / 2) * visibleFractionY);

  // In theory both formulas agree via the viewport aspect ratio. The vertical
  // value is the one PerspectiveCamera needs directly.
  const aspect = viewWidth / viewHeight;
  const fromHorizontal = 2 * Math.atan(Math.tan(visibleHorizontalFov / 2) / aspect);
  const result = (visibleVerticalFov + fromHorizontal) / 2;
  return Math.min(95, Math.max(24, result * RAD2DEG));
}

/**
 * Picks the default virtual-camera pitch for the camera fallback.
 *
 * Real camera feeds have a narrower visible vertical FOV than the demo lens, so
 * the demo pitch (-16.5°) would place Santa so close that his hat is cropped by
 * the top edge on a portrait phone. Instead we find the closest reticle
 * distance at which a full-height Santa still fits above the floor hit (feet in
 * the centre of the screen) and derive the matching downward pitch.
 * When even the farthest hit cannot fit the whole figure, the reticle simply
 * sits at the maximum distance; framing after placement is handled separately.
 */
export function computeScanPitch(
  fovDeg: number,
  cameraHeight = CAMERA_HEIGHT,
  maxSantaHeight = SANTA_HEIGHT_MAX + 0.1,
  minDistance = RETICLE_MIN_DISTANCE,
  maxDistance = RETICLE_MAX_DISTANCE,
): number {
  const halfFov = (Math.max(10, Math.min(120, fovDeg)) * DEG2RAD) / 2;
  // Keep ~12% of the half-FOV as headroom so the hat clears the top bar.
  const budget = halfFov * 0.88;
  const aboveEye = Math.max(0.05, maxSantaHeight - cameraHeight);
  const fits = (horizontal: number) =>
    Math.atan2(cameraHeight, horizontal) + Math.atan2(aboveEye, horizontal) <= budget;

  // `minDistance` / `maxDistance` are distances along the view ray (as
  // returned by getReticleHit), so convert them to horizontal floor distances.
  const horizontal = (rayDistance: number) =>
    Math.sqrt(Math.max(0.01, rayDistance * rayDistance - cameraHeight * cameraHeight));
  const minHorizontal = horizontal(minDistance);
  const maxHorizontal = Math.max(minHorizontal, horizontal(maxDistance));

  let distance = maxHorizontal;
  if (fits(maxHorizontal)) {
    let lo = minHorizontal;
    let hi = maxHorizontal;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    distance = hi;
  }
  return -Math.atan2(cameraHeight, distance);
}

export function computeDemoFov(viewWidth: number, viewHeight: number): number {
  if (viewWidth <= 0 || viewHeight <= 0) return 52;
  const aspect = viewWidth / viewHeight;
  if (aspect < 0.8) return 52;
  if (aspect < 1.2) return 46;
  return 38;
}

const _forward = new THREE.Vector3();
const _hit = new THREE.Vector3();

/**
 * Intersects the centre of the virtual camera view with the floor plane (y=0).
 * Returns null when the camera looks at the horizon / too close / too far.
 */
export function getReticleHit(
  camera: THREE.PerspectiveCamera,
  outPoint?: THREE.Vector3,
  planeY = 0,
  minDistance = RETICLE_MIN_DISTANCE,
  maxDistance = RETICLE_MAX_DISTANCE,
): { point: THREE.Vector3; distance: number } | null {
  camera.getWorldDirection(_forward);
  if (_forward.y > -0.055) return null;

  const t = (planeY - camera.position.y) / _forward.y;
  if (!Number.isFinite(t) || t < minDistance || t > maxDistance) return null;

  _hit.copy(_forward).multiplyScalar(t).add(camera.position);
  _hit.y = planeY;
  const target = outPoint ?? new THREE.Vector3();
  target.copy(_hit);
  return { point: target, distance: t };
}

/** Normalises an angle to (-PI, PI]. */
export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/** Shortest-path angular interpolation. */
export function lerpAngle(from: number, to: number, t: number): number {
  return from + normalizeAngle(to - from) * t;
}

export function easeOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - x, 3);
}

export function easeInCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x;
}

export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutBack(t: number, overshoot = 1.7): number {
  const x = Math.min(1, Math.max(0, t));
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}
