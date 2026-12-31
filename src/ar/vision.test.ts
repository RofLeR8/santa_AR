import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  SANTA_VISION,
  gazeForwardFromAngles,
  isCameraInSantaFieldOfView,
  type VisionSample,
} from './vision';

const DEG = Math.PI / 180;

/** Santa at the origin looking at +Z; viewer camera 4.7 m away at eye-ish height. */
function makeSample(overrides: Partial<{
  yaw: number;
  pitch: number;
  camera: [number, number, number];
  cameraForward: [number, number, number];
}> = {}): VisionSample {
  const santaEye = new THREE.Vector3(0, 1.56, 0);
  const cameraPosition = new THREE.Vector3(...(overrides.camera ?? [0, 1.4, 4.7]));
  const santaForward = gazeForwardFromAngles(
    (overrides.yaw ?? 0) * DEG,
    (overrides.pitch ?? 0) * DEG,
  );
  const cameraForward = new THREE.Vector3(...(overrides.cameraForward ?? [0, 0, -1]));
  return {
    santaEye,
    santaForward,
    santaTarget: santaEye.clone(),
    cameraPosition,
    cameraForward: cameraForward.normalize(),
  };
}

describe('isCameraInSantaFieldOfView', () => {
  it('notices an aimed camera straight in front of a level gaze', () => {
    expect(isCameraInSantaFieldOfView(makeSample())).toBe(true);
  });

  it('ignores the camera while Santa looks down at his hands', () => {
    expect(isCameraInSantaFieldOfView(makeSample({ pitch: -24 }))).toBe(false);
  });

  it('ignores the camera when Santa turns his head past the horizontal limit', () => {
    expect(isCameraInSantaFieldOfView(makeSample({ yaw: 22 }))).toBe(true);
    expect(isCameraInSantaFieldOfView(makeSample({ yaw: 34 }))).toBe(false);
    expect(isCameraInSantaFieldOfView(makeSample({ yaw: -34 }))).toBe(false);
  });

  it('ignores the camera outside the vertical limit', () => {
    // Camera 1.4 m high at 4.7 m reads about -2° elevation; a 14° downward gaze
    // leaves it 12° above the axis (inside 19°), a 23° downward gaze does not.
    expect(isCameraInSantaFieldOfView(makeSample({ pitch: -14 }))).toBe(true);
    expect(isCameraInSantaFieldOfView(makeSample({ pitch: -23 }))).toBe(false);
  });

  it('ignores a camera that is behind Santa', () => {
    expect(
      isCameraInSantaFieldOfView(makeSample({ camera: [0, 1.4, -4.7], cameraForward: [0, 0, 1] })),
    ).toBe(false);
  });

  it('requires the camera lens to be pointed back at Santa', () => {
    // Camera looks 50° to the side: Santa is outside the 36° aim cone.
    const yawAway = 50 * DEG;
    expect(
      isCameraInSantaFieldOfView(
        makeSample({ cameraForward: [Math.sin(yawAway), 0, -Math.cos(yawAway)] }),
      ),
    ).toBe(false);
    // A camera panned 25° to the side still keeps Santa in frame.
    const slightlyOff = 25 * DEG;
    expect(
      isCameraInSantaFieldOfView(
        makeSample({ cameraForward: [Math.sin(slightlyOff), 0, -Math.cos(slightlyOff)] }),
      ),
    ).toBe(true);
  });

  it('rejects cameras that are too close or too far away', () => {
    expect(isCameraInSantaFieldOfView(makeSample({ camera: [0, 1.5, 0.1] }))).toBe(false);
    expect(
      isCameraInSantaFieldOfView(makeSample({ camera: [0, 1.5, SANTA_VISION.maxDistance + 0.5] })),
    ).toBe(false);
  });

  it('respects a custom configuration', () => {
    const narrow = { ...SANTA_VISION, horizontalHalfAngle: 10 * DEG };
    expect(isCameraInSantaFieldOfView(makeSample({ yaw: 20 }), narrow)).toBe(false);
    expect(isCameraInSantaFieldOfView(makeSample({ yaw: 5 }), narrow)).toBe(true);
  });
});
