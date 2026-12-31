import * as THREE from 'three';
import { clamp } from '../config';
import { easeOutCubic } from './cameraMath';
import { createRadialTexture, createSnapBurstTexture } from './proceduralTextures';

/**
 * Short-lived sparkle at Santa's fingertips at the exact moment he snaps.
 * It bridges the visual gap between the snap gesture and the snow vortex that
 * starts rising from his boots a fraction of a second later.
 */
export class SnapBurst {
  readonly group = new THREE.Group();

  private readonly flash: THREE.Sprite;
  private readonly ring: THREE.Sprite;
  private readonly flashMaterial: THREE.SpriteMaterial;
  private readonly ringMaterial: THREE.SpriteMaterial;
  private readonly disposables: Array<{ dispose(): void }> = [];

  private active = false;
  private elapsed = 0;
  private readonly duration = 0.52;
  private size = 1;

  constructor() {
    this.group.name = 'SnapBurst';
    this.group.visible = false;

    const flashTexture = createRadialTexture(
      [
        [0, 'rgba(255, 255, 255, 1)'],
        [0.24, 'rgba(205, 240, 255, 0.92)'],
        [0.55, 'rgba(130, 200, 255, 0.32)'],
        [1, 'rgba(100, 170, 255, 0)'],
      ],
      128,
    );
    this.flashMaterial = new THREE.SpriteMaterial({
      map: flashTexture,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.flash = new THREE.Sprite(this.flashMaterial);
    this.flash.renderOrder = 64;
    this.flash.scale.setScalar(0.001);
    this.group.add(this.flash);

    const ringTexture = createSnapBurstTexture();
    this.ringMaterial = new THREE.SpriteMaterial({
      map: ringTexture,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.ring = new THREE.Sprite(this.ringMaterial);
    this.ring.renderOrder = 63;
    this.ring.scale.setScalar(0.001);
    this.group.add(this.ring);

    this.disposables.push(flashTexture, this.flashMaterial, ringTexture, this.ringMaterial);
  }

  /** Fires the sparkle at a world position (Santa's snapping hand). */
  trigger(point: THREE.Vector3, size = 1): void {
    this.active = true;
    this.elapsed = 0;
    this.size = Math.max(0.5, Math.min(2, size));
    this.group.position.copy(point);
    this.group.visible = true;
    this.flash.scale.setScalar(0.001);
    this.ring.scale.setScalar(0.001);
    this.flashMaterial.opacity = 0;
    this.ringMaterial.opacity = 0;
    this.ringMaterial.rotation = 0;
  }

  reset(): void {
    this.active = false;
    this.group.visible = false;
    this.flashMaterial.opacity = 0;
    this.ringMaterial.opacity = 0;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;
    const t = clamp(this.elapsed / this.duration, 0, 1);
    const out = 1 - t;
    const pop = easeOutCubic(Math.min(1, t * 3.2));
    const fade = easeOutCubic(t);

    this.flash.scale.setScalar((0.26 + pop * 0.72 + fade * 0.24) * this.size);
    this.flashMaterial.opacity = out * out * 0.95;

    this.ring.scale.setScalar((0.12 + easeOutCubic(t) * 1.38) * this.size);
    this.ringMaterial.opacity = Math.pow(out, 1.35) * 0.95;
    this.ringMaterial.rotation = t * 0.9;

    if (t >= 1) this.reset();
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.group.removeFromParent();
  }
}
