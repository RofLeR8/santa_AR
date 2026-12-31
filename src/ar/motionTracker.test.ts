import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  VisualTranslationTracker,
  estimateFlow,
  pixelFlowToCameraStep,
  warpFrameByRotation,
} from './motionTracker';

const W = 48;
const H = 96;
const FOCAL = 100;

/** Smooth, textured world radiance depending only on view direction. */
function radiance(dir: THREE.Vector3): number {
  const az = Math.atan2(dir.x, -dir.z);
  const el = Math.asin(Math.max(-1, Math.min(1, dir.y)));
  const value =
    0.5 +
    0.2 * Math.sin(6 * az + 2 * el) +
    0.16 * Math.cos(11 * az - 5 * el) +
    0.14 * Math.sin(17 * el + 3 * az) +
    0.08 * Math.cos(23 * az + 7 * el);
  return value;
}

/** Renders the world radiance from a camera at the origin with orientation `quat`. */
function renderView(quat: THREE.Quaternion): Float32Array {
  const out = new Float32Array(W * H);
  const ray = new THREE.Vector3();
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      ray.set((x - cx) / FOCAL, -(y - cy) / FOCAL, -1).applyQuaternion(quat).normalize();
      out[y * W + x] = radiance(ray);
    }
  }
  return out;
}

/** Builds current(x, y) = previous(x + dx, y + dy) with bilinear sampling. */
function shiftImage(source: Float32Array, dx: number, dy: number): Float32Array {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x + dx;
      const v = y + dy;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      const at = (px: number, py: number) =>
        source[Math.min(H - 1, Math.max(0, py)) * W + Math.min(W - 1, Math.max(0, px))];
      out[y * W + x] =
        at(x0, y0) * (1 - fx) * (1 - fy) +
        at(x0 + 1, y0) * fx * (1 - fy) +
        at(x0, y0 + 1) * (1 - fx) * fy +
        at(x0 + 1, y0 + 1) * fx * fy;
    }
  }
  return out;
}

describe('estimateFlow', () => {
  it('recovers a pure content shift', () => {
    const previous = renderView(new THREE.Quaternion());
    const current = shiftImage(previous, 1.4, -0.8);
    const flow = estimateFlow(current, previous, W, H);
    expect(flow.valid).toBe(true);
    expect(flow.dx).toBeCloseTo(1.4, 1);
    expect(flow.dy).toBeCloseTo(-0.8, 1);
  });

  it('reports no flow for identical frames', () => {
    const frame = renderView(new THREE.Quaternion());
    const flow = estimateFlow(frame, frame, W, H);
    expect(flow.valid).toBe(true);
    expect(Math.hypot(flow.dx, flow.dy)).toBeLessThan(0.02);
  });

  it('rejects flat frames without texture', () => {
    const flat = new Float32Array(W * H).fill(0.5);
    const flow = estimateFlow(flat, flat, W, H);
    expect(flow.valid).toBe(false);
  });
});

describe('warpFrameByRotation', () => {
  it('turns a pure camera rotation into zero residual flow', () => {
    const base = new THREE.Quaternion();
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.09);
    const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.05);
    const rotated = yaw.clone().multiply(pitch);

    const prev = renderView(base);
    const cur = renderView(rotated);

    // Without rotation compensation the turn looks like a large shift.
    const raw = estimateFlow(cur, prev, W, H);
    expect(raw.valid).toBe(true);
    expect(Math.hypot(raw.dx, raw.dy)).toBeGreaterThan(2);

    const warped = new Float32Array(W * H);
    warpFrameByRotation(prev, W, H, FOCAL, rotated, warped);
    const flow = estimateFlow(cur, warped, W, H);
    expect(flow.valid).toBe(true);
    expect(Math.hypot(flow.dx, flow.dy)).toBeLessThan(0.12);
  });
});

describe('VisualTranslationTracker (simulated camera feed)', () => {
  const VIEW_W = 390;
  const VIEW_H = 844;
  const FOV_DEG = 50;
  const SCENE_DEPTH = 3;
  const FRAME_DT = 1 / 30;

  interface SimState {
    position: THREE.Vector3;
    quat: THREE.Quaternion;
    /** Orientation of the textured wall (fixed in world space). */
    baseQuat: THREE.Quaternion;
    time: number;
  }

  /** Radiance of a textured fronto-parallel wall at z = -SCENE_DEPTH. */
  function wallRadiance(x: number, y: number): number {
    const value =
      0.5 +
      0.18 * Math.sin(5.3 * x + 1.7 * y) +
      0.15 * Math.cos(8.1 * x - 6.4 * y) +
      0.12 * Math.sin(13.7 * y + 4.2 * x) +
      0.07 * Math.cos(21.1 * x + 9.3 * y);
    return Math.max(0, Math.min(1, value));
  }

  const invBaseQuat = new THREE.Quaternion();
  const relQuat = new THREE.Quaternion();

  function renderSimFrame(state: SimState, width: number, height: number): Uint8ClampedArray {
    const focal = height / 2 / Math.tan((FOV_DEG * Math.PI) / 360);
    const cx = (width - 1) / 2;
    const cy = (height - 1) / 2;
    // Camera pose expressed in the fixed wall frame (wall = plane z = -DEPTH
    // with texture coordinates x, y).
    invBaseQuat.copy(state.baseQuat).invert();
    relQuat.copy(invBaseQuat).multiply(state.quat);
    const camX = state.position.x;
    const camY = state.position.y;
    const camZ = state.position.z;
    const offset = new THREE.Vector3(camX, camY, camZ).applyQuaternion(invBaseQuat);
    const ray = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        ray.set((x - cx) / focal, -(y - cy) / focal, -1).applyQuaternion(relQuat);
        const t = (-SCENE_DEPTH - offset.z) / dir.copy(ray).z;
        const wx = offset.x + ray.x * t;
        const wy = offset.y + ray.y * t;
        const v = Math.round(wallRadiance(wx, wy) * 255);
        const p = (y * width + x) * 4;
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
        data[p + 3] = 255;
      }
    }
    return data;
  }

  function installFakeDom(state: SimState) {
    const ctx = {
      drawImage: () => undefined,
      getImageData: (_x: number, _y: number, width: number, height: number) => ({
        data: renderSimFrame(state, width, height),
      }),
    };
    const doc = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ctx,
      }),
    };
    vi.stubGlobal('document', doc);
  }

  function makeVideo(state: SimState) {
    return {
      readyState: 2,
      videoWidth: 1280,
      videoHeight: 720,
      get currentTime() {
        return state.time;
      },
    } as unknown as HTMLVideoElement;
  }

  function runFrames(
    tracker: VisualTranslationTracker,
    state: SimState,
    video: HTMLVideoElement,
    frames: number,
    onFrame: (frame: number) => void,
  ): THREE.Vector3 {
    const total = new THREE.Vector3();
    const delta = new THREE.Vector3();
    for (let frame = 0; frame < frames; frame++) {
      onFrame(frame);
      state.time += FRAME_DT;
      const moved = tracker.update(
        {
          video,
          viewWidth: VIEW_W,
          viewHeight: VIEW_H,
          fovDeg: FOV_DEG,
          cameraQuaternion: state.quat,
          depth: SCENE_DEPTH,
          dt: FRAME_DT,
          allow: true,
        },
        delta,
      );
      if (moved) total.add(delta);
    }
    return total;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('follows a sideways phone move and keeps the anchor fixed in world space', () => {
    const state: SimState = {
      position: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      baseQuat: new THREE.Quaternion(),
      time: 0,
    };
    installFakeDom(state);
    const video = makeVideo(state);
    const tracker = new VisualTranslationTracker();

    // Warm up the first reference frame.
    runFrames(tracker, state, video, 1, () => undefined);

    // 0.48 m to the right at 0.6 m/s.
    const total = runFrames(tracker, state, video, 24, (frame) => {
      state.position.set((frame + 1) * 0.025, 0, 0);
    });

    expect(total.x).toBeGreaterThan(0.3);
    expect(total.x).toBeLessThan(0.55);
    expect(Math.abs(total.y)).toBeLessThan(0.03);
    expect(Math.abs(total.z)).toBeLessThan(0.03);
  });

  it('stays put for a static camera', () => {
    const state: SimState = {
      position: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      baseQuat: new THREE.Quaternion(),
      time: 0,
    };
    installFakeDom(state);
    const video = makeVideo(state);
    const tracker = new VisualTranslationTracker();
    const total = runFrames(tracker, state, video, 60, () => undefined);
    expect(total.length()).toBeLessThan(0.005);
  });

  it('does not invent motion while the phone turns quickly', () => {
    const state: SimState = {
      position: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      baseQuat: new THREE.Quaternion(),
      time: 0,
    };
    installFakeDom(state);
    const video = makeVideo(state);
    const tracker = new VisualTranslationTracker();
    const yawAxis = new THREE.Vector3(0, 1, 0);
    let yaw = 0;

    // Warm-up + 0.5 s pan at ~1.15 rad/s (fast look-around), then hold still.
    const total = runFrames(tracker, state, video, 25, (frame) => {
      if (frame > 0 && frame <= 15) yaw += 1.15 * FRAME_DT;
      state.quat.setFromAxisAngle(yawAxis, yaw);
    });
    expect(total.length()).toBeLessThan(0.045);
  });

  it('maps camera-local motion into world space using the camera orientation', () => {
    const facing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const state: SimState = {
      position: new THREE.Vector3(),
      quat: facing.clone(),
      baseQuat: facing.clone(),
      time: 0,
    };
    installFakeDom(state);
    const video = makeVideo(state);
    const tracker = new VisualTranslationTracker();
    runFrames(tracker, state, video, 1, () => undefined);

    // The camera faces world -X, so its local right is world -Z.
    const total = runFrames(tracker, state, video, 24, (frame) => {
      state.position.set(0, 0, -(frame + 1) * 0.025);
    });
    expect(total.z).toBeLessThan(-0.3);
    expect(total.z).toBeGreaterThan(-0.55);
    expect(Math.abs(total.x)).toBeLessThan(0.03);
  });
});

describe('pixelFlowToCameraStep', () => {
  it('maps content shifting left to moving right and content shifting down to moving up', () => {
    const step = new THREE.Vector3();
    expect(pixelFlowToCameraStep(1, 0, 100, 3, step)).toBe(true);
    expect(step.x).toBeCloseTo(0.03, 5);
    expect(step.y).toBeCloseTo(0, 5);

    expect(pixelFlowToCameraStep(0, -1, 100, 3, step)).toBe(true);
    expect(step.x).toBeCloseTo(0, 5);
    expect(step.y).toBeCloseTo(0.03, 5);

    expect(pixelFlowToCameraStep(0, 1, 100, 3, step)).toBe(true);
    expect(step.y).toBeCloseTo(-0.03, 5);
  });

  it('ignores sub-deadband noise', () => {
    const step = new THREE.Vector3(1, 1, 1);
    expect(pixelFlowToCameraStep(0.03, -0.02, 100, 3, step)).toBe(false);
    expect(step.length()).toBe(0);
  });

  it('scales with scene depth', () => {
    const near = new THREE.Vector3();
    const far = new THREE.Vector3();
    pixelFlowToCameraStep(1, 0, 100, 2, near);
    pixelFlowToCameraStep(1, 0, 100, 4, far);
    expect(far.x).toBeCloseTo(near.x * 2, 5);
  });
});
