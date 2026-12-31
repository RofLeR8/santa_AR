import * as THREE from 'three';
import { createRadialTexture } from './proceduralTextures';

export interface SwirlOptions {
  count: number;
  seed: number;
  /** Size multiplier for particles (1 = default). */
  size?: number;
  /** Fraction of particles that are golden sparkles instead of snowflakes. */
  sparkleRatio?: number;
  /** Peak swirl radius in metres. */
  radius?: number;
}

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uPointScale;
  uniform vec3 uOrigin;
  uniform float uRadius;

  attribute vec3 aSeed;   // x: initial angle, y: radial factor, z: life offset
  attribute float aSpeed;
  attribute float aSize;
  attribute float aKind;

  varying float vAlpha;
  varying float vKind;
  varying float vTwinkle;

  void main() {
    float life = fract(aSeed.z + uTime * aSpeed * 0.34);
    float grow = smoothstep(0.0, 0.16, life);
    float radius = uRadius * mix(0.10, 1.0, aSeed.y) * (0.35 + 0.82 * grow) * (0.72 + 0.5 * life);
    float angle = aSeed.x + uTime * (0.8 + 1.7 * aSeed.y) * (0.55 + 0.45 * aSpeed);

    vec3 p = uOrigin;
    p.x += cos(angle) * radius;
    p.z += sin(angle) * radius;
    p.y += 0.035 + life * (0.85 + 2.55 * aSeed.y) + 0.08 * sin(angle * 2.0 + uTime * 2.1);

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float fadeIn = smoothstep(0.0, 0.12, life);
    float fadeOut = 1.0 - smoothstep(0.68, 1.0, life);
    float twinkle = 0.62 + 0.38 * sin(uTime * (3.6 + aSpeed * 4.0) + aSeed.x * 19.0);
    vTwinkle = twinkle;
    vAlpha = uIntensity * fadeIn * fadeOut * (0.5 + 0.5 * twinkle);
    vKind = aKind;

    float perspective = clamp(6.5 / max(0.8, -mvPosition.z), 0.55, 2.6);
    gl_PointSize = aSize * uPointScale * perspective * (0.55 + 0.45 * fadeIn);
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;

  uniform vec3 uColorSnow;
  uniform vec3 uColorGold;

  varying float vAlpha;
  varying float vKind;
  varying float vTwinkle;

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);

    float alpha;
    vec3 color;

    if (vKind < 0.42) {
      // Soft snowflake: glowing core plus a subtle six-armed cross.
      float core = smoothstep(0.46, 0.04, d);
      float arms = max(
        exp(-abs(p.x) * 30.0) * exp(-abs(p.y) * 6.5),
        exp(-abs(p.y) * 30.0) * exp(-abs(p.x) * 6.5)
      );
      float diag = max(
        exp(-abs(p.x - p.y) * 38.0) * exp(-abs(p.x + p.y) * 8.5),
        exp(-abs(p.x + p.y) * 38.0) * exp(-abs(p.x - p.y) * 8.5)
      );
      alpha = clamp(core * 0.85 + (arms + diag * 0.65) * 0.5, 0.0, 1.0) * vAlpha;
      color = mix(uColorSnow, vec3(1.0), 0.25);
    } else {
      // Golden four-pointed sparkle.
      float cross = max(
        exp(-abs(p.x) * 32.0) * exp(-abs(p.y) * 6.5),
        exp(-abs(p.y) * 32.0) * exp(-abs(p.x) * 6.5)
      );
      float core = smoothstep(0.18, 0.0, d);
      alpha = clamp(cross * 1.35 + core, 0.0, 1.0) * vAlpha * (0.6 + 0.4 * vTwinkle);
      color = uColorGold;
    }

    if (alpha < 0.012) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

/**
 * GPU-driven vortex of snowflakes and golden sparkles. Particles follow looping
 * helical paths around a fixed origin; a single intensity uniform controls the
 * fade-in, hold and fade-out of the whole effect.
 */
export class MagicSnow {
  readonly group = new THREE.Group();
  private readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.BufferGeometry;
  private readonly ring: THREE.Mesh;
  private readonly ringMaterial: THREE.MeshBasicMaterial;
  private readonly ringDisposables: Array<{ dispose(): void }> = [];

  private active = false;
  private elapsed = 0;
  private holdDuration = 12;
  private fadeOutDuration = 2.6;
  private ringDuration = 1.05;
  private ringMaxScale = 5.2;
  private peakIntensity = 1;

  constructor(options: SwirlOptions) {
    this.group.name = 'MagicSnow';
    this.geometry = new THREE.BufferGeometry();

    let seed = options.seed >>> 0;
    const random = () => {
      seed += 0x6d2b79f5;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const count = options.count;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    const kinds = new Float32Array(count);
    const sparkleRatio = options.sparkleRatio ?? 0.34;
    const sizeFactor = options.size ?? 1;

    for (let i = 0; i < count; i++) {
      seeds[i * 3] = random() * Math.PI * 2;
      seeds[i * 3 + 1] = Math.pow(random(), 0.72);
      seeds[i * 3 + 2] = random();
      speeds[i] = 0.72 + random() * 0.62;
      const sparkle = random() < sparkleRatio;
      kinds[i] = sparkle ? 1 : 0;
      const base = sparkle ? 11 + random() * 10 : 6.5 + random() * 9;
      // Outer particles are slightly smaller so the vortex has depth.
      const radial = 1 - seeds[i * 3 + 1] * 0.26;
      sizes[i] = base * sizeFactor * radial;
    }

    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    this.geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.geometry.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 20);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uPointScale: { value: 1 },
        uOrigin: { value: new THREE.Vector3() },
        uRadius: { value: options.radius ?? 1.05 },
        uColorSnow: { value: new THREE.Color(0xd7ebff) },
        uColorGold: { value: new THREE.Color(0xffd27a) },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    this.points.visible = false;
    this.group.add(this.points);

    // Expanding shockwave ring on the floor at the moment of magic.
    const ringGeo = new THREE.RingGeometry(0.34, 0.42, 72);
    ringGeo.rotateX(-Math.PI / 2);
    const glowMap = createRadialTexture(
      [
        [0, 'rgba(255,255,255,0.0)'],
        [0.55, 'rgba(255,240,205,0.25)'],
        [0.82, 'rgba(255,205,130,0.75)'],
        [1, 'rgba(255,205,130,0)'],
      ],
      128,
    );
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: 0xffe1a6,
      map: glowMap,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.ring = new THREE.Mesh(ringGeo, this.ringMaterial);
    this.ring.rotation.x = 0;
    this.ring.position.y = 0.025;
    this.ring.renderOrder = 19;
    this.ring.visible = false;
    this.group.add(this.ring);

    this.ringDisposables.push(ringGeo, glowMap, this.ringMaterial);
  }

  /** Starts (or restarts) the vortex centred at the given floor position. */
  trigger(
    origin: THREE.Vector3,
    options: { hold?: number; fadeOut?: number; intensity?: number; ring?: boolean } = {},
  ): void {
    this.active = true;
    this.elapsed = 0;
    this.holdDuration = options.hold ?? 12;
    this.fadeOutDuration = options.fadeOut ?? 2.6;
    this.peakIntensity = options.intensity ?? 1;
    const showRing = options.ring ?? true;

    (this.material.uniforms.uOrigin.value as THREE.Vector3).set(origin.x, origin.y, origin.z);
    this.material.uniforms.uTime.value = 0;
    this.material.uniforms.uIntensity.value = 0;
    this.points.visible = true;

    this.ring.position.x = origin.x;
    this.ring.position.z = origin.z;
    this.ring.position.y = origin.y + 0.025;
    this.ring.scale.setScalar(0.25);
    this.ring.visible = showRing;
    this.ringMaterial.opacity = showRing ? 0.95 : 0;
  }

  reset(): void {
    this.active = false;
    this.elapsed = 0;
    this.material.uniforms.uIntensity.value = 0;
    this.points.visible = false;
    this.ring.visible = false;
    this.ringMaterial.opacity = 0;
  }

  get isActive(): boolean {
    return this.active;
  }

  update(dt: number, pointScale: number): void {
    if (!this.group.visible) return;
    // The shockwave ring can finish while particles keep swirling.
    if (this.ring.visible) {
      const t = Math.min(1, this.elapsed / this.ringDuration);
      const eased = 1 - Math.pow(1 - t, 3);
      this.ring.scale.setScalar(0.25 + eased * this.ringMaxScale);
      this.ringMaterial.opacity = Math.pow(1 - t, 1.7) * 0.95;
      if (t >= 1) this.ring.visible = false;
    }

    if (!this.active) return;
    this.elapsed += dt;
    const total = this.holdDuration + this.fadeOutDuration;
    if (this.elapsed >= total) {
      this.reset();
      return;
    }
    const fadeIn = Math.min(1, this.elapsed / 0.2);
    const fadeOut =
      this.elapsed <= this.holdDuration
        ? 1
        : Math.max(0, 1 - (this.elapsed - this.holdDuration) / this.fadeOutDuration);
    const smoothOut = fadeOut * fadeOut * (3 - 2 * fadeOut);
    this.material.uniforms.uIntensity.value = this.peakIntensity * fadeIn * smoothOut;
    this.material.uniforms.uTime.value = this.elapsed;
    this.material.uniforms.uPointScale.value = pointScale;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    for (const item of this.ringDisposables) item.dispose();
    this.group.removeFromParent();
  }
}

/**
 * Snowy puff flung from under Santa's boots while he runs. A simpler CPU-driven
 * particle pool: short-lived, gravity-affected puffs that fade quickly.
 */
export class SnowTrail {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly positions: Float32Array;
  private readonly velocities: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly maxCount: number;
  private cursor = 0;
  private readonly texture: THREE.CanvasTexture;

  constructor(maxCount = 90) {
    this.maxCount = maxCount;
    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.life = new Float32Array(maxCount);
    this.maxLife = new Float32Array(maxCount);

    this.texture = createRadialTexture(
      [
        [0, 'rgba(255,255,255,1)'],
        [0.35, 'rgba(230,243,255,0.75)'],
        [0.75, 'rgba(200,228,255,0.22)'],
        [1, 'rgba(200,228,255,0)'],
      ],
      64,
    );

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30);

    this.material = new THREE.PointsMaterial({
      map: this.texture,
      color: 0xeaf4ff,
      size: 0.14,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 18;
  }

  emit(origin: THREE.Vector3, direction: THREE.Vector3, count = 3): void {
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.maxCount;
      const spread = (Math.random() - 0.5) * 0.65;
      const side = (Math.random() - 0.5) * 0.7;
      this.positions[i * 3] = origin.x + (Math.random() - 0.5) * 0.35;
      this.positions[i * 3 + 1] = 0.04 + Math.random() * 0.12;
      this.positions[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.35;
      this.velocities[i * 3] = direction.x * (0.5 + Math.random() * 0.8) + side - spread * 0.5;
      this.velocities[i * 3 + 1] = 0.7 + Math.random() * 1.2;
      this.velocities[i * 3 + 2] = direction.z * (0.5 + Math.random() * 0.8) + spread;
      this.maxLife[i] = 0.65 + Math.random() * 0.55;
      this.life[i] = this.maxLife[i];
    }
  }

  reset(): void {
    this.life.fill(0);
    this.positions.fill(0);
    this.geometry.attributes.position.needsUpdate = true;
  }

  update(dt: number): void {
    let anyAlive = false;
    for (let i = 0; i < this.maxCount; i++) {
      if (this.life[i] <= 0) {
        this.positions[i * 3 + 1] = -100;
        continue;
      }
      anyAlive = true;
      this.life[i] -= dt;
      this.velocities[i * 3 + 1] -= 2.8 * dt;
      this.positions[i * 3] += this.velocities[i * 3] * dt;
      this.positions[i * 3 + 1] += this.velocities[i * 3 + 1] * dt;
      this.positions[i * 3 + 2] += this.velocities[i * 3 + 2] * dt;
      if (this.positions[i * 3 + 1] < 0.02) {
        this.positions[i * 3 + 1] = 0.02;
        this.velocities[i * 3 + 1] *= -0.25;
      }
    }
    this.points.visible = anyAlive;
    this.geometry.attributes.position.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.points.removeFromParent();
  }
}
