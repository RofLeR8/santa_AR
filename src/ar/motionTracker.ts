import * as THREE from 'three';
import { clamp } from '../config';

/**
 * Visual translation tracker for the non-WebXR camera fallback (iOS Safari and
 * other browsers without `immersive-ar`).
 *
 * Without WebXR there is no positional tracking: DeviceOrientation only rotates
 * the virtual camera around a fixed point, so when the phone is physically
 * carried sideways Santa stays pinned to the screen while the real room slides
 * with the camera feed. This module estimates that lateral/vertical camera
 * motion from the camera video itself:
 *
 *  1. The previous low-resolution grayscale frame is warped into the current
 *     frame's orientation using the known camera rotation (pure-rotation
 *     homography), so turning the phone produces no fake translation flow.
 *  2. Lucas–Kanade global translation between the warped previous frame and the
 *     current frame gives the residual shift caused by camera translation.
 *  3. The shift is converted to metres using the assumed scene depth (the
 *     distance to Santa's placement point), smoothed, and returned as a
 *     world-space camera displacement.
 *
 * The result is a pragmatic pseudo-6DoF anchor: the virtual camera follows the
 * phone's short sideways/vertical movements, keeping Santa attached to the
 * floor spot in the real room.
 */

const TARGET_WIDTH = 48;
const MIN_HEIGHT = 32;
const MAX_HEIGHT = 120;
/** Residual shifts smaller than this (in low-res pixels) are treated as noise. */
const DEADBAND_PX = 0.08;
const MAX_FLOW_PX = 4;
const MAX_STEP_METERS = 0.06;
const MAX_SPEED = 1.2;
/** Raw camera speeds below this (m/s) are ignored (keeps the anchor drift-free). */
const MIN_RAW_SPEED = 0.055;
/**
 * Rotation speed (rad/s) above which translation is progressively ignored.
 * Rotation compensation relies on the sensor rotation matching the video frame
 * timing, which gets unreliable during fast turns.
 */
const ROT_SPEED_GATE_START = 0.35;
const ROT_SPEED_GATE_END = 1.4;

const _identity = new THREE.Quaternion();
const _warpRay = new THREE.Vector3();

function smoothstep(edge0: number, edge1: number, value: number): number {
  const raw = clamp((value - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return raw * raw * (3 - 2 * raw);
}

export interface FlowResult {
  /** Pixel shift (dx, dy) such that current(x, y) ≈ previous(x + dx, y + dy). */
  dx: number;
  dy: number;
  /** True when there was enough texture and a well-conditioned solution. */
  valid: boolean;
}

/**
 * Global translation between two equally sized grayscale images using
 * Lucas–Kanade least squares with a robust weighting pass. Pixels where
 * `previous` is not finite (outside the warped frame) are skipped.
 */
export function estimateFlow(
  current: Float32Array,
  previous: Float32Array,
  width: number,
  height: number,
  margin = 3,
): FlowResult {
  const result: FlowResult = { dx: 0, dy: 0, valid: false };
  if (width <= margin * 2 + 2 || height <= margin * 2 + 2) return result;

  let sumIx = 0;
  let sumIy = 0;
  let sumIt = 0;
  let count = 0;

  // First pass: means so global auto-exposure changes do not bias the flow.
  for (let y = margin; y < height - margin; y++) {
    const row = y * width;
    for (let x = margin; x < width - margin; x++) {
      const p = row + x;
      const centre = previous[p];
      const left = previous[p - 1];
      const right = previous[p + 1];
      const up = previous[p - width];
      const down = previous[p + width];
      if (
        !Number.isFinite(centre) ||
        !Number.isFinite(left) ||
        !Number.isFinite(right) ||
        !Number.isFinite(up) ||
        !Number.isFinite(down)
      ) {
        continue;
      }
      sumIx += (right - left) * 0.5;
      sumIy += (down - up) * 0.5;
      sumIt += current[p] - centre;
      count++;
    }
  }
  if (count < 64) return result;

  const meanIx = sumIx / count;
  const meanIy = sumIy / count;
  const meanIt = sumIt / count;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sxt = 0;
  let syt = 0;

  // Second pass: robustly weighted normal equations.
  for (let y = margin; y < height - margin; y++) {
    const row = y * width;
    for (let x = margin; x < width - margin; x++) {
      const p = row + x;
      const centre = previous[p];
      const left = previous[p - 1];
      const right = previous[p + 1];
      const up = previous[p - width];
      const down = previous[p + width];
      if (
        !Number.isFinite(centre) ||
        !Number.isFinite(left) ||
        !Number.isFinite(right) ||
        !Number.isFinite(up) ||
        !Number.isFinite(down)
      ) {
        continue;
      }
      const ix = (right - left) * 0.5 - meanIx;
      const iy = (down - up) * 0.5 - meanIy;
      const it = current[p] - centre - meanIt;
      // Down-weight pixels with large temporal differences (moving objects,
      // compression artefacts, wrong depth, exposure changes).
      const weight = 1 / (1 + (it / 0.12) * (it / 0.12));
      sxx += weight * ix * ix;
      syy += weight * iy * iy;
      sxy += weight * ix * iy;
      sxt += weight * ix * it;
      syt += weight * iy * it;
    }
  }

  const det = sxx * syy - sxy * sxy;
  const energy = (sxx + syy) / count;
  if (det < 1e-12 || energy < 2e-6) return result;

  const dx = (syy * sxt - sxy * syt) / det;
  const dy = (sxx * syt - sxy * sxt) / det;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return result;
  if (Math.hypot(dx, dy) > MAX_FLOW_PX * 1.5) return result;

  result.dx = dx;
  result.dy = dy;
  result.valid = true;
  return result;
}

/**
 * Warps a grayscale frame into a new camera orientation (pure rotation), so
 * that `out(x, y)` samples `source` along the same world direction as a camera
 * rotated by `rotation` from the source frame's orientation would see it.
 *
 * `rotation` maps rays of the new camera frame into the source camera frame
 * (i.e. `qSource⁻¹ * qNew`). Out-of-view pixels are set to NaN.
 */
export function warpFrameByRotation(
  source: Float32Array,
  width: number,
  height: number,
  focal: number,
  rotation: THREE.Quaternion,
  out: Float32Array,
): void {
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      _warpRay.set((x - cx) / focal, -(y - cy) / focal, -1).applyQuaternion(rotation);
      if (_warpRay.z > -1e-4) {
        out[p] = NaN;
        continue;
      }
      const u = cx + (focal * _warpRay.x) / -_warpRay.z;
      const v = cy - (focal * _warpRay.y) / -_warpRay.z;
      out[p] = sampleBilinear(source, width, height, u, v);
    }
  }
}

/**
 * Converts a residual pixel shift into a camera-local displacement in metres.
 * `focal` is the focal length in the same (low-res) pixels, `depth` the assumed
 * scene distance. Returns false when the shift is below the noise deadband.
 */
export function pixelFlowToCameraStep(
  dxPx: number,
  dyPx: number,
  focal: number,
  depth: number,
  out: THREE.Vector3,
): boolean {
  if (Math.hypot(dxPx, dyPx) < DEADBAND_PX) {
    out.set(0, 0, 0);
    return false;
  }
  const scale = depth / Math.max(1e-3, focal);
  // estimateFlow solves current(x, y) ≈ previous(x + dx, y + dy):
  // moving the camera right shifts scene content left (dx > 0), moving it up
  // shifts content down (dy < 0). Image y grows downwards.
  const right = clamp(dxPx, -MAX_FLOW_PX, MAX_FLOW_PX) * scale;
  const up = clamp(-dyPx, -MAX_FLOW_PX, MAX_FLOW_PX) * scale;
  out.set(right, up, 0);
  return out.lengthSq() > 0;
}

export interface TrackerFrameInput {
  video: HTMLVideoElement;
  viewWidth: number;
  viewHeight: number;
  /** Vertical field of view of the virtual camera in degrees. */
  fovDeg: number;
  /** Current world orientation of the virtual camera. */
  cameraQuaternion: THREE.Quaternion;
  /** Assumed scene depth in metres (distance to Santa's anchor point). */
  depth: number;
  /** Frame delta in seconds. */
  dt: number;
  /** False while tracking must stay off (no orientation, front camera, demo). */
  allow: boolean;
}

export class VisualTranslationTracker {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private failed = false;
  private width = 0;
  private height = 0;

  private prev = new Float32Array(0);
  private cur = new Float32Array(0);
  private warped = new Float32Array(0);
  private hasPrev = false;
  private readonly prevQuat = new THREE.Quaternion();
  private lastVideoTime = -1;
  private pendingDt = 0;
  private readonly velocity = new THREE.Vector3();

  private readonly rotation = new THREE.Quaternion();
  private readonly targetVelocity = new THREE.Vector3();
  private readonly localStep = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  /** Forgets the previous frame and stops any residual velocity. */
  reset(): void {
    this.hasPrev = false;
    this.lastVideoTime = -1;
    this.pendingDt = 0;
    this.velocity.set(0, 0, 0);
  }

  /**
   * Processes the latest camera video frame. Writes the world-space camera
   * displacement for this call into `out` and returns true when non-zero.
   */
  update(input: TrackerFrameInput, out: THREE.Vector3): boolean {
    out.set(0, 0, 0);
    if (!input.allow || this.failed) {
      if (this.hasPrev) this.reset();
      return false;
    }
    const video = input.video;
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      this.hasPrev = false;
      return false;
    }

    this.pendingDt += input.dt;
    const videoTime = video.currentTime;
    if (this.hasPrev && Math.abs(videoTime - this.lastVideoTime) < 1e-6) return false;

    const viewAspect = input.viewWidth / Math.max(1, input.viewHeight);
    const width = TARGET_WIDTH;
    const height = clamp(Math.round(width / Math.max(0.25, viewAspect)), MIN_HEIGHT, MAX_HEIGHT);
    if (!this.ensureCanvas(width, height)) return false;

    // Match the CSS `object-fit: cover` crop so tracker pixels line up with the
    // virtual camera's projection.
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const videoAspect = vw / vh;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;
    if (videoAspect > viewAspect) {
      sw = vh * viewAspect;
      sx = (vw - sw) / 2;
    } else {
      sh = vw / viewAspect;
      sy = (vh - sh) / 2;
    }

    const ctx = this.ctx;
    if (!ctx) return false;
    try {
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
        this.cur[p] =
          (pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114) / 255;
      }
    } catch {
      // Canvas readback can be blocked on unusual platforms — fail soft.
      this.failed = true;
      this.reset();
      return false;
    }

    const dtSample = clamp(this.pendingDt, 1 / 240, 0.2);
    this.pendingDt = 0;
    this.lastVideoTime = videoTime;

    if (!this.hasPrev) {
      this.prev.set(this.cur);
      this.prevQuat.copy(input.cameraQuaternion);
      this.hasPrev = true;
      return false;
    }

    // Rotation from the current camera frame into the previous one.
    this.rotation.copy(this.prevQuat).invert().multiply(input.cameraQuaternion);
    const rotationAngle = this.tmpQuat
      .copy(this.prevQuat)
      .invert()
      .multiply(input.cameraQuaternion)
      .angleTo(_identity);
    const rotationSpeed = rotationAngle / dtSample;
    const gate = 1 - smoothstep(ROT_SPEED_GATE_START, ROT_SPEED_GATE_END, rotationSpeed);

    // Warp the previous frame into the current orientation (pure rotation).
    const fovRad = (input.fovDeg * Math.PI) / 180;
    const focal = height / 2 / Math.tan(fovRad / 2);
    warpFrameByRotation(this.prev, width, height, focal, this.rotation, this.warped);

    const flow = estimateFlow(this.cur, this.warped, width, height);
    // Store the current frame as the next reference.
    this.prev.set(this.cur);
    this.prevQuat.copy(input.cameraQuaternion);

    if (!flow.valid || gate <= 0.001) {
      // Turning the phone: coast the existing estimate down instead of adding
      // rotation-compensation noise to the position.
      this.velocity.multiplyScalar(Math.exp(-dtSample * 10));
      return false;
    }

    const moved = pixelFlowToCameraStep(flow.dx, flow.dy, focal, input.depth, this.localStep);
    if (!moved) {
      this.velocity.multiplyScalar(Math.exp(-dtSample * 14));
      return false;
    }

    // Camera-local right/up → world space.
    this.targetVelocity
      .copy(this.localStep)
      .applyQuaternion(input.cameraQuaternion)
      .multiplyScalar(1 / dtSample);
    if (this.targetVelocity.length() < MIN_RAW_SPEED) {
      this.velocity.multiplyScalar(Math.exp(-dtSample * 14));
      return false;
    }
    this.targetVelocity.clampLength(0, MAX_SPEED);
    const smoothing = 1 - Math.exp(-dtSample * 10);
    this.velocity.lerp(this.targetVelocity, smoothing);
    this.velocity.clampLength(0, MAX_SPEED);

    out.copy(this.velocity).multiplyScalar(dtSample * gate);
    if (out.lengthSq() < 1e-10) {
      out.set(0, 0, 0);
      return false;
    }
    out.clampLength(0, MAX_STEP_METERS);
    return true;
  }

  private ensureCanvas(width: number, height: number): boolean {
    if (!this.canvas) {
      if (typeof document === 'undefined') {
        this.failed = true;
        return false;
      }
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      if (!this.ctx) {
        this.failed = true;
        return false;
      }
    }
    if (this.width === width && this.height === height) return true;
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.prev = new Float32Array(width * height);
    this.cur = new Float32Array(width * height);
    this.warped = new Float32Array(width * height);
    this.hasPrev = false;
    return true;
  }
}

/** Bilinear sample; returns NaN outside the image bounds so edge pixels are skipped. */
function sampleBilinear(
  data: Float32Array,
  width: number,
  height: number,
  u: number,
  v: number,
): number {
  if (u < 0 || v < 0 || u > width - 1 || v > height - 1) return NaN;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = u - x0;
  const fy = v - y0;
  const a = data[y0 * width + x0];
  const b = data[y0 * width + x1];
  const c = data[y1 * width + x0];
  const d = data[y1 * width + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
