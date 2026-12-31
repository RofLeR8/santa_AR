import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  computeCoverVerticalFov,
  computeDemoFov,
  computeScanPitch,
  damp,
  easeInCubic,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  getReticleHit,
  lerpAngle,
  normalizeAngle,
} from './cameraMath';

function makeCamera(pitchDeg: number, height = 1.4): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(52, 390 / 844, 0.05, 80);
  camera.position.set(0, height, 0);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(THREE.MathUtils.degToRad(pitchDeg), 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

describe('computeCoverVerticalFov', () => {
  it('matches the cropped part of a landscape feed on a portrait phone', () => {
    const fov = computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 390,
      viewHeight: 844,
    });
    // Only ~26% of the horizontal frame stays visible with object-fit: cover.
    expect(fov).toBeCloseTo(38.732, 2);
  });

  it('matches the cropped part of a landscape feed on a landscape phone', () => {
    const fov = computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 844,
      viewHeight: 390,
    });
    expect(fov).toBeCloseTo(32.211, 2);
  });

  it('keeps the full long-side FOV for a native portrait video on a portrait phone', () => {
    const fov = computeCoverVerticalFov({
      videoWidth: 1080,
      videoHeight: 1920,
      viewWidth: 390,
      viewHeight: 844,
    });
    expect(fov).toBeCloseTo(64, 4);
  });

  it('is identical for a square preview regardless of orientation', () => {
    const square = computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 1080,
      viewHeight: 1080,
    });
    expect(square).toBeCloseTo(computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 390,
      viewHeight: 844,
    }), 6);
  });

  it('respects a custom long-side FOV', () => {
    const wide = computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 1920,
      viewHeight: 1080,
      longFovDeg: 50,
    });
    expect(wide).toBeLessThan(computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 1920,
      viewHeight: 1080,
    }));
  });

  it('falls back to 52° for invalid dimensions', () => {
    const invalid = [
      { videoWidth: 0, videoHeight: 1080, viewWidth: 390, viewHeight: 844 },
      { videoWidth: 1920, videoHeight: -1, viewWidth: 390, viewHeight: 844 },
      { videoWidth: 1920, videoHeight: 1080, viewWidth: 0, viewHeight: 844 },
      { videoWidth: 1920, videoHeight: 1080, viewWidth: 390, viewHeight: Number.NaN },
      { videoWidth: Number.POSITIVE_INFINITY, videoHeight: 1080, viewWidth: 390, viewHeight: 844 },
    ];
    for (const input of invalid) {
      expect(computeCoverVerticalFov(input)).toBe(52);
    }
  });

  it('clamps extreme aspect ratios to the supported range', () => {
    const narrow = computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 10000,
      viewHeight: 10,
    });
    expect(narrow).toBe(24);
  });
});

describe('computeDemoFov', () => {
  it('chooses a wider lens for tall phones', () => {
    expect(computeDemoFov(390, 844)).toBe(52);
    expect(computeDemoFov(800, 900)).toBe(46);
    expect(computeDemoFov(1440, 900)).toBe(38);
    expect(computeDemoFov(0, 900)).toBe(52);
  });
});

describe('computeScanPitch', () => {
  it('places the portrait reticle where a full-height Santa fits with headroom', () => {
    const fov = computeCoverVerticalFov({
      videoWidth: 1920,
      videoHeight: 1080,
      viewWidth: 390,
      viewHeight: 844,
    });
    const pitch = computeScanPitch(fov);
    expect(pitch).toBeLessThan(0);

    const camera = new THREE.PerspectiveCamera(fov, 390 / 844, 0.05, 80);
    camera.position.set(0, 1.4, 0);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(pitch, 0, 0);
    camera.updateMatrixWorld(true);
    const hit = getReticleHit(camera);
    expect(hit).not.toBeNull();
    // Hit distance is measured along the view ray (6.65 m horizontally).
    expect(hit!.distance).toBeCloseTo(6.797, 2);
    expect(Math.abs(hit!.point.z)).toBeCloseTo(6.651, 2);
    expect(THREE.MathUtils.radToDeg(-pitch)).toBeCloseTo(11.887, 2);

    // A 1.9 m Santa plus 0.1 m headroom fits within 88% of the half-FOV above
    // the centre-screen floor hit (i.e. his hat clears the top bar).
    const horizontal = Math.abs(hit!.point.z);
    const topDeg = THREE.MathUtils.radToDeg(Math.atan2(2.0 - 1.4, horizontal));
    const feetDeg = THREE.MathUtils.radToDeg(Math.atan2(1.4, horizontal));
    const budget = fov * 0.5 * 0.88;
    expect(topDeg + feetDeg).toBeLessThanOrEqual(budget + 1e-6);
    expect(topDeg + feetDeg).toBeGreaterThan(budget - 0.35);
  });

  it('keeps the reticle valid when the vertical FOV is too narrow to fit', () => {
    const pitch = computeScanPitch(32.2114);
    const hit = getReticleHit(makeCamera(THREE.MathUtils.radToDeg(pitch)));
    expect(hit).not.toBeNull();
    // The hit lands at (but never beyond) the maximum valid ray distance.
    expect(hit!.distance).toBeCloseTo(6.8, 3);
    expect(THREE.MathUtils.radToDeg(-pitch)).toBeCloseTo(11.881, 2);
    // Even narrower lenses clamp to the same maximum-distance pitch.
    expect(computeScanPitch(20)).toBeCloseTo(pitch, 10);
    expect(getReticleHit(makeCamera(THREE.MathUtils.radToDeg(computeScanPitch(20))))).not.toBeNull();
  });

  it('moves the reticle closer for wide lenses', () => {
    const pitch = computeScanPitch(52);
    expect(THREE.MathUtils.radToDeg(-pitch)).toBeCloseTo(15.9135, 2);
    const hit = getReticleHit(makeCamera(THREE.MathUtils.radToDeg(pitch)));
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(5.106, 2);
    expect(Math.abs(hit!.point.z)).toBeCloseTo(4.9103, 2);
  });
});

describe('getReticleHit', () => {
  it('hits the floor at the default camera pitch', () => {
    const camera = makeCamera(-16.5);
    const hit = getReticleHit(camera);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(4.929, 2);
    expect(hit!.point.x).toBeCloseTo(0, 5);
    expect(hit!.point.y).toBe(0);
    expect(hit!.point.z).toBeCloseTo(-4.726, 2);
  });

  it('returns null while looking at or above the horizon', () => {
    expect(getReticleHit(makeCamera(0))).toBeNull();
    expect(getReticleHit(makeCamera(25))).toBeNull();
    // A shallow downward glance would hit beyond the usable distance.
    expect(getReticleHit(makeCamera(-4))).toBeNull();
  });

  it('rejects hits closer than the minimum distance and farther than the maximum', () => {
    const steep = makeCamera(-80); // distance ≈ 1.42 m
    expect(getReticleHit(steep, undefined, 0, 1.7, 6.8)).toBeNull();
    expect(getReticleHit(steep, undefined, 0, 1.3, 6.8)).not.toBeNull();

    const far = makeCamera(-10); // distance ≈ 8.06 m
    expect(getReticleHit(far, undefined, 0, 1.7, 6.8)).toBeNull();
    expect(getReticleHit(far, undefined, 0, 1.7, 9)).not.toBeNull();
  });

  it('supports a raised floor plane and writes into the provided vector', () => {
    const camera = makeCamera(-16.5);
    const out = new THREE.Vector3();
    const hit = getReticleHit(camera, out, 0.5);
    expect(hit).not.toBeNull();
    expect(hit!.point).toBe(out);
    expect(out.y).toBe(0.5);
    expect(hit!.distance).toBeCloseTo((1.4 - 0.5) / Math.sin(THREE.MathUtils.degToRad(16.5)), 4);
  });
});

describe('angle and easing helpers', () => {
  it('normalises angles to (-PI, PI]', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(Math.PI)).toBeCloseTo(Math.PI, 10);
    expect(normalizeAngle(-Math.PI)).toBeCloseTo(Math.PI, 10);
    expect(normalizeAngle((3 * Math.PI) / 2)).toBeCloseTo(-Math.PI / 2, 10);
    expect(normalizeAngle((-3 * Math.PI) / 2)).toBeCloseTo(Math.PI / 2, 10);
    expect(normalizeAngle(Math.PI * 5)).toBeCloseTo(Math.PI, 10);
  });

  it('interpolates angles along the shortest path', () => {
    const from = THREE.MathUtils.degToRad(170);
    const to = THREE.MathUtils.degToRad(-170);
    expect(lerpAngle(from, to, 0.5)).toBeCloseTo(Math.PI, 6);
    expect(lerpAngle(from, to, 0)).toBeCloseTo(from, 10);
    // The end value is equivalent to `to` modulo a full turn.
    expect(normalizeAngle(lerpAngle(from, to, 1))).toBeCloseTo(-from, 6);
  });

  it('eases and clamps progress values', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBe(0.875);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(-2)).toBe(0);
    expect(easeOutCubic(3)).toBe(1);

    expect(easeInCubic(0.5)).toBe(0.125);
    expect(easeInOutCubic(0.25)).toBe(0.0625);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(0.75)).toBe(0.9375);

    expect(easeOutBack(0)).toBeCloseTo(0, 12);
    expect(easeOutBack(1)).toBe(1);
    expect(easeOutBack(0.6)).toBeGreaterThan(1);
    expect(easeOutBack(-1)).toBeCloseTo(0, 12);
    expect(easeOutBack(2)).toBe(1);
  });

  it('damps toward a target frame-rate independently', () => {
    expect(damp(0, 10, 1, 0)).toBe(0);
    expect(damp(0, 10, 1, 1)).toBeCloseTo(10 * (1 - Math.exp(-1)), 10);
    expect(damp(5, 5, 4, 0.1)).toBe(5);
    expect(damp(0, 10, 100, 1)).toBeCloseTo(10, 10);
  });
});
