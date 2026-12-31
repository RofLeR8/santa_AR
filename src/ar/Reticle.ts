import * as THREE from 'three';
import { createRadialTexture } from './proceduralTextures';

const GOLD = 0xffd27a;
const ICE = 0xfff4de;

/**
 * The floor placement indicator: a softly glowing golden ring with dashed
 * snowflake-like orbit marks. Purely additive so it reads on any floor.
 */
export class Reticle {
  readonly group = new THREE.Group();
  private readonly spinner = new THREE.Group();
  private readonly pulse = new THREE.Group();
  private readonly glow: THREE.Mesh;
  private readonly outerRing: THREE.Mesh;
  private readonly outerRingMat: THREE.MeshBasicMaterial;
  private readonly innerRingMat: THREE.MeshBasicMaterial;
  private readonly tickMat: THREE.MeshBasicMaterial;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private visible = false;
  private age = 0;

  constructor() {
    this.group.name = 'FloorReticle';
    this.group.visible = false;
    this.group.matrixAutoUpdate = true;

    const glowTexture = createRadialTexture(
      [
        [0, 'rgba(255, 214, 138, 0.55)'],
        [0.35, 'rgba(255, 190, 102, 0.24)'],
        [0.7, 'rgba(255, 170, 80, 0.06)'],
        [1, 'rgba(255, 170, 80, 0)'],
      ],
      256,
    );
    this.disposables.push(glowTexture);

    const additive = (color: number, opacity: number) =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });

    // Soft floor glow
    const glowGeo = new THREE.PlaneGeometry(1.15, 1.15);
    glowGeo.rotateX(-Math.PI / 2);
    this.glowMat = new THREE.MeshBasicMaterial({
      map: glowTexture,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.glow = new THREE.Mesh(glowGeo, this.glowMat);
    this.glow.position.y = 0.002;
    this.glow.renderOrder = 40;
    this.group.add(this.glow);

    // Main ring
    const outerGeo = new THREE.RingGeometry(0.245, 0.272, 72);
    outerGeo.rotateX(-Math.PI / 2);
    this.outerRingMat = additive(GOLD, 0.95);
    this.outerRing = new THREE.Mesh(outerGeo, this.outerRingMat);
    this.outerRing.renderOrder = 42;
    this.pulse.add(this.outerRing);

    // Inner ring
    const innerGeo = new THREE.RingGeometry(0.062, 0.078, 48);
    innerGeo.rotateX(-Math.PI / 2);
    this.innerRingMat = additive(ICE, 0.9);
    const innerRing = new THREE.Mesh(innerGeo, this.innerRingMat);
    innerRing.renderOrder = 42;
    this.pulse.add(innerRing);

    // Dashed orbit marks
    const tickGeo = new THREE.CircleGeometry(0.022, 12);
    tickGeo.rotateX(-Math.PI / 2);
    this.tickMat = additive(GOLD, 0.88);
    const tickCount = 12;
    for (let i = 0; i < tickCount; i++) {
      const angle = (i / tickCount) * Math.PI * 2;
      const tick = new THREE.Mesh(tickGeo, this.tickMat);
      const long = i % 3 === 0;
      tick.scale.setScalar(long ? 1.35 : 0.72);
      tick.position.set(Math.cos(angle) * 0.36, 0.002, Math.sin(angle) * 0.36);
      tick.renderOrder = 42;
      this.spinner.add(tick);
    }

    // Four small diamond pointers just outside the ring
    const diamondGeo = new THREE.CircleGeometry(0.036, 4);
    diamondGeo.rotateX(-Math.PI / 2);
    diamondGeo.rotateY(Math.PI / 4);
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const diamond = new THREE.Mesh(diamondGeo, this.tickMat);
      diamond.position.set(Math.cos(angle) * 0.31, 0.003, Math.sin(angle) * 0.31);
      diamond.rotation.y = -angle;
      diamond.renderOrder = 43;
      this.spinner.add(diamond);
    }

    this.pulse.add(this.spinner);
    this.group.add(this.pulse);

    // Slightly raised above the real floor to avoid z-fighting in WebXR.
    this.group.position.y = 0.01;

    this.disposables.push(
      glowGeo,
      outerGeo,
      innerGeo,
      tickGeo,
      diamondGeo,
      this.glowMat,
      this.outerRingMat,
      this.innerRingMat,
      this.tickMat,
    );
  }

  set visibleNow(value: boolean) {
    if (value && !this.visible) this.age = 0;
    this.visible = value;
    this.group.visible = value;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** Positions the reticle in world/reference space using a flat position. */
  setPosition(x: number, z: number, y = 0.01): void {
    this.group.position.set(x, y, z);
    this.group.quaternion.identity();
  }

  /** Applies a hit-test pose matrix (WebXR). Y axis is assumed to be the surface normal. */
  setPoseFromMatrix(matrix: THREE.Matrix4): void {
    _pos.setFromMatrixPosition(matrix);
    _quat.setFromRotationMatrix(matrix);
    _scale.setFromMatrixScale(matrix);
    // Keep our own uniform scale; only position and orientation are borrowed.
    this.group.position.copy(_pos);
    this.group.position.y += 0.006;
    this.group.quaternion.copy(_quat);
    void _scale;
  }

  update(dt: number, time: number): void {
    if (!this.visible) return;
    this.age += dt;
    this.spinner.rotation.y += dt * 0.55;
    const pulseScale = 1 + 0.055 * Math.sin(time * 3.4);
    const intro = Math.min(1, this.age / 0.28);
    const easedIntro = 1 - Math.pow(1 - intro, 3);
    this.pulse.scale.setScalar(pulseScale * (0.55 + 0.45 * easedIntro));
    const wave = 0.5 + 0.5 * Math.sin(time * 3.1);
    this.outerRingMat.opacity = 0.72 + wave * 0.26;
    this.innerRingMat.opacity = 0.65 + (1 - wave) * 0.3;
    this.tickMat.opacity = 0.6 + wave * 0.34;
    this.glowMat.opacity = 0.72 + wave * 0.22;
    this.outerRing.scale.setScalar(1 + 0.03 * Math.sin(time * 3.4 + 0.8));
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.group.removeFromParent();
  }
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
