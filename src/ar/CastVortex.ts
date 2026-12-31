import * as THREE from 'three';
import { clamp } from '../config';
import { easeInOutCubic, easeOutCubic } from './cameraMath';
import { createRadialTexture } from './proceduralTextures';

export interface CastVortexOptions {
  count: number;
  seed: number;
  /** Size multiplier for particles (1 = default). */
  size?: number;
  /** Fraction of particles that are golden sparkles instead of snowflakes. */
  sparkleRatio?: number;
}

const particleVertex = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  uniform float uIntensity;
  uniform float uPointScale;
  uniform vec3 uOrigin;
  uniform float uRadius;
  uniform float uHeight;

  attribute vec3 aSeed;   // x: initial angle, y: radial factor, z: life offset
  attribute float aHeight; // per-flake height factor
  attribute float aSpeed;
  attribute float aSize;
  attribute float aKind;

  varying float vAlpha;
  varying float vKind;
  varying float vTwinkle;

  void main() {
    // Flakes flow upward through the vortex; uTime is the accumulated spin.
    float life = fract(aSeed.z + uTime * aSpeed * 0.085);
    float grow = mix(0.42, 1.0, uProgress);
    float height = life * uHeight * grow * aHeight;

    // Funnel profile: narrow around his boots, widest around the shoulders
    // and hat, with a slight bell opening toward the top.
    float profile = 0.4 + 0.58 * smoothstep(0.0, 0.46, life) + 0.22 * sin(life * 3.14159265);

    float radius = uRadius * mix(0.42, 1.0, uProgress) * profile * (0.3 + 0.7 * aSeed.y);
    float angle =
      aSeed.x +
      uTime * (0.82 + 0.72 * aSeed.y) * (0.75 + 0.45 * aSpeed) +
      life * 2.6;

    vec3 p = uOrigin;
    p.x += cos(angle) * radius;
    p.z += sin(angle) * radius;
    p.y += 0.03 + height + 0.07 * sin(angle * 2.0 + uTime * 1.8) * (0.4 + 0.6 * life);

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float fadeIn = smoothstep(0.0, 0.1, life);
    float fadeOut = 1.0 - smoothstep(0.7, 1.0, life);
    float twinkle = 0.62 + 0.38 * sin(uTime * (3.2 + aSpeed * 3.6) + aSeed.x * 23.0);
    vTwinkle = twinkle;
    vAlpha = uIntensity * fadeIn * fadeOut * (0.55 + 0.45 * twinkle);
    vKind = aKind;

    float perspective = clamp(6.5 / max(0.8, -mvPosition.z), 0.5, 2.8);
    gl_PointSize = aSize * uPointScale * perspective * (0.62 + 0.55 * uProgress);
  }
`;

const particleFragment = /* glsl */ `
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

const coreVertex = /* glsl */ `
  uniform float uProgress;
  uniform float uHeight;
  uniform float uRadius;
  uniform vec3 uOrigin;

  varying vec2 vUv;

  void main() {
    vec3 p = position;
    float grow = mix(0.42, 1.0, uProgress);
    p.x *= uRadius * 0.94 * grow;
    p.z *= uRadius * 0.94 * grow;
    p.y *= uHeight * mix(0.45, 1.0, uProgress) * 1.02;
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(p + uOrigin, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const coreFragment = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uIntensity;

  varying vec2 vUv;

  void main() {
    float a = vUv.x * 6.2831853;
    float y = vUv.y;
    // Helical wisps of blown snow wrapping around the column.
    float w1 = 0.5 + 0.5 * sin(a * 4.0 + y * 11.0 - uTime * 2.2);
    float w2 = 0.5 + 0.5 * sin(a * 7.0 - y * 16.0 + uTime * 3.1 + 1.7);
    float w3 = 0.5 + 0.5 * sin(a * 2.0 + y * 5.0 - uTime * 1.3 + 0.4);
    float streaks = pow(w1, 3.0) * 0.55 + pow(w2, 4.0) * 0.35 + pow(w3, 2.0) * 0.3;
    float vertical = smoothstep(0.0, 0.1, y) * (1.0 - smoothstep(0.6, 1.0, y));
    float alpha = streaks * vertical * uIntensity * 0.5;
    if (alpha < 0.01) discard;
    vec3 color = mix(vec3(0.6, 0.79, 1.0), vec3(0.94, 0.98, 1.0), streaks * 0.6);
    gl_FragColor = vec4(color, alpha);
  }
`;

/**
 * Snow vortex summoned by Santa while he casts his spell: a spiral column of
 * flakes and sparkles that builds from his feet to above his hat, speeds up as
 * he levitates and spins, then bursts into a flash as he vanishes and fades
 * into the lingering home swirl.
 */
export class CastVortex {
  readonly group = new THREE.Group();

  private readonly points: THREE.Points;
  private readonly particleMaterial: THREE.ShaderMaterial;
  private readonly particleGeometry: THREE.BufferGeometry;

  private readonly core: THREE.Mesh;
  private readonly coreMaterial: THREE.ShaderMaterial;
  private readonly coreGeometry: THREE.BufferGeometry;

  private readonly baseGlow: THREE.Mesh;
  private readonly baseGlowMaterial: THREE.MeshBasicMaterial;
  private readonly baseGlowGeometry: THREE.BufferGeometry;

  private readonly ring: THREE.Mesh;
  private readonly ringMaterial: THREE.MeshBasicMaterial;
  private readonly ringGeometry: THREE.BufferGeometry;

  private readonly flash: THREE.Sprite;
  private readonly flashMaterial: THREE.SpriteMaterial;

  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly origin = new THREE.Vector3();

  private active = false;
  private elapsed = 0;
  private spin = 0;
  private buildDuration = 3;
  private holdDuration = 0.3;
  private fadeOutDuration = 1.5;
  private peakIntensity = 1;
  private baseRadius = 1.08;
  private baseHeight = 3.02;

  private flashTime = -1;
  private flashStrength = 1;

  constructor(options: CastVortexOptions) {
    this.group.name = 'CastVortex';

    // --- Particles ---------------------------------------------------------
    this.particleGeometry = new THREE.BufferGeometry();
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
    const heights = new Float32Array(count);
    const speeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    const kinds = new Float32Array(count);
    const sparkleRatio = options.sparkleRatio ?? 0.32;
    const sizeFactor = options.size ?? 1.1;

    for (let i = 0; i < count; i++) {
      seeds[i * 3] = random() * Math.PI * 2;
      seeds[i * 3 + 1] = Math.pow(random(), 0.7);
      seeds[i * 3 + 2] = random();
      heights[i] = 0.62 + random() * 0.5;
      speeds[i] = 0.72 + random() * 0.62;
      const sparkle = random() < sparkleRatio;
      kinds[i] = sparkle ? 1 : 0;
      const base = sparkle ? 12 + random() * 10 : 8 + random() * 11;
      sizes[i] = base * sizeFactor * (1 - seeds[i * 3 + 1] * 0.2);
    }

    this.particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.particleGeometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    this.particleGeometry.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
    this.particleGeometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    this.particleGeometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.particleGeometry.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    this.particleGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30);

    this.particleMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uIntensity: { value: 0 },
        uPointScale: { value: 1 },
        uOrigin: { value: new THREE.Vector3() },
        uRadius: { value: this.baseRadius },
        uHeight: { value: this.baseHeight },
        uColorSnow: { value: new THREE.Color(0xe2f1ff) },
        uColorGold: { value: new THREE.Color(0xffd27a) },
      },
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(this.particleGeometry, this.particleMaterial);
    this.points.frustumCulled = false;
    this.points.renderOrder = 21;
    this.points.visible = false;
    this.group.add(this.points);

    // --- Swirling funnel core ---------------------------------------------
    this.coreGeometry = new THREE.CylinderGeometry(1, 0.42, 1, 48, 16, true);
    this.coreGeometry.translate(0, 0.5, 0);
    this.coreMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uIntensity: { value: 0 },
        uOrigin: { value: new THREE.Vector3() },
        uRadius: { value: this.baseRadius },
        uHeight: { value: this.baseHeight },
      },
      vertexShader: coreVertex,
      fragmentShader: coreFragment,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.core = new THREE.Mesh(this.coreGeometry, this.coreMaterial);
    this.core.frustumCulled = false;
    this.core.renderOrder = 17;
    this.core.visible = false;
    this.group.add(this.core);

    // --- Cold glow on the floor around his feet ---------------------------
    const glowMap = createRadialTexture(
      [
        [0, 'rgba(210, 238, 255, 0.85)'],
        [0.35, 'rgba(140, 200, 255, 0.45)'],
        [0.72, 'rgba(90, 150, 240, 0.16)'],
        [1, 'rgba(80, 140, 230, 0)'],
      ],
      128,
    );
    this.baseGlowGeometry = new THREE.PlaneGeometry(1, 1);
    this.baseGlowGeometry.rotateX(-Math.PI / 2);
    this.baseGlowMaterial = new THREE.MeshBasicMaterial({
      map: glowMap,
      color: 0xbfe4ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.baseGlow = new THREE.Mesh(this.baseGlowGeometry, this.baseGlowMaterial);
    this.baseGlow.renderOrder = 16;
    this.baseGlow.visible = false;
    this.group.add(this.baseGlow);

    // --- Golden-white expanding shockwave ring -----------------------------
    const ringMap = createRadialTexture(
      [
        [0, 'rgba(255,255,255,0.0)'],
        [0.55, 'rgba(220,242,255,0.35)'],
        [0.82, 'rgba(255,226,160,0.85)'],
        [1, 'rgba(255,214,140,0)'],
      ],
      128,
    );
    this.ringGeometry = new THREE.RingGeometry(0.34, 0.42, 72);
    this.ringGeometry.rotateX(-Math.PI / 2);
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: 0xffe6b8,
      map: ringMap,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.ring = new THREE.Mesh(this.ringGeometry, this.ringMaterial);
    this.ring.position.y = 0.025;
    this.ring.renderOrder = 19;
    this.ring.visible = false;
    this.group.add(this.ring);

    // --- Vanish flash ------------------------------------------------------
    const flashMap = createRadialTexture(
      [
        [0, 'rgba(255,255,255,1)'],
        [0.28, 'rgba(225,245,255,0.9)'],
        [0.6, 'rgba(150,205,255,0.35)'],
        [1, 'rgba(120,180,255,0)'],
      ],
      128,
    );
    this.flashMaterial = new THREE.SpriteMaterial({
      map: flashMap,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.flash = new THREE.Sprite(this.flashMaterial);
    this.flash.scale.setScalar(0.001);
    this.flash.visible = false;
    this.flash.renderOrder = 60;
    this.group.add(this.flash);

    this.disposables.push(
      glowMap,
      this.baseGlowGeometry,
      this.baseGlowMaterial,
      ringMap,
      this.ringGeometry,
      this.ringMaterial,
      flashMap,
      this.flashMaterial,
      this.coreGeometry,
      this.coreMaterial,
      this.particleGeometry,
      this.particleMaterial,
    );
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Starts the vortex spell centred on the floor point where Santa stands. */
  trigger(
    origin: THREE.Vector3,
    options: {
      build: number;
      hold?: number;
      fadeOut?: number;
      intensity?: number;
      height?: number;
    },
  ): void {
    this.active = true;
    this.elapsed = 0;
    this.spin = 0;
    this.buildDuration = Math.max(0.2, options.build);
    this.holdDuration = options.hold ?? 0.3;
    this.fadeOutDuration = options.fadeOut ?? 1.5;
    this.peakIntensity = options.intensity ?? 1;
    const height = options.height ?? 1.8;
    const scale = height / 1.8;
    this.baseRadius = 1.08 * scale;
    this.baseHeight = height * 1.68;

    this.origin.set(origin.x, origin.y, origin.z);
    for (const material of [this.particleMaterial, this.coreMaterial]) {
      material.uniforms.uOrigin.value.copy(this.origin);
      material.uniforms.uRadius.value = this.baseRadius;
      material.uniforms.uHeight.value = this.baseHeight;
      material.uniforms.uProgress.value = 0;
      material.uniforms.uIntensity.value = 0;
      material.uniforms.uTime.value = 0;
    }
    this.points.visible = true;
    this.core.visible = true;

    this.baseGlow.position.set(this.origin.x, this.origin.y + 0.022, this.origin.z);
    this.baseGlow.scale.setScalar(0.6);
    this.baseGlowMaterial.opacity = 0;
    this.baseGlow.visible = true;

    this.ring.position.set(this.origin.x, this.origin.y + 0.026, this.origin.z);
    this.ring.scale.setScalar(0.3);
    this.ringMaterial.opacity = 0;
    this.ring.visible = true;

    this.flash.position.set(this.origin.x, this.origin.y + height * 0.58, this.origin.z);
    this.flash.visible = false;
    this.flashMaterial.opacity = 0;
    this.flash.scale.setScalar(0.001);
    this.flashTime = -1;
  }

  /** Bright magical flash at the moment Santa disappears into the vortex. */
  burst(strength = 1): void {
    if (!this.active) return;
    this.flashTime = 0;
    this.flashStrength = strength;
    this.flash.visible = true;
    this.flashMaterial.opacity = 0.95 * strength;
    this.flash.scale.setScalar(0.4);
  }

  reset(): void {
    this.active = false;
    this.elapsed = 0;
    this.flashTime = -1;
    this.particlesOff();
  }

  private particlesOff(): void {
    this.points.visible = false;
    this.core.visible = false;
    this.baseGlow.visible = false;
    this.ring.visible = false;
    this.flash.visible = false;
    this.particleMaterial.uniforms.uIntensity.value = 0;
    this.coreMaterial.uniforms.uIntensity.value = 0;
    this.baseGlowMaterial.opacity = 0;
    this.ringMaterial.opacity = 0;
    this.flashMaterial.opacity = 0;
    this.flash.scale.setScalar(0.001);
  }

  update(dt: number, pointScale: number): void {
    // Flash can outlive the vortex (it starts at the very end of the build).
    if (this.flash.visible) {
      this.flashTime += dt;
      const duration = 0.55;
      const t = clamp(this.flashTime / duration, 0, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const size = (0.4 + eased * 3.4) * (this.baseHeight / 3.02) * (0.75 + 0.25 * this.flashStrength);
      this.flash.scale.setScalar(size);
      this.flashMaterial.opacity = (1 - t) * (1 - t) * 0.95 * this.flashStrength;
      if (t >= 1) {
        this.flash.visible = false;
        this.flashTime = -1;
      }
    }

    if (!this.active) return;

    this.elapsed += dt;
    const total = this.buildDuration + this.holdDuration + this.fadeOutDuration;
    if (this.elapsed >= total) {
      this.reset();
      return;
    }

    const build = clamp(this.elapsed / this.buildDuration, 0, 1);
    const eased = easeInOutCubic(build);
    // The vortex spins faster and faster as it builds up.
    this.spin += dt * (1.1 + 11.8 * eased);

    const fadeIn = clamp(build / 0.55, 0, 1);
    const smoothIn = fadeIn * fadeIn * (3 - 2 * fadeIn);
    let envelope = smoothIn;
    if (this.elapsed > this.buildDuration + this.holdDuration) {
      const out = clamp(
        1 - (this.elapsed - this.buildDuration - this.holdDuration) / this.fadeOutDuration,
        0,
        1,
      );
      envelope *= out * out * (3 - 2 * out);
    }
    const pulse = 0.92 + 0.08 * Math.sin(this.spin * 2.3);
    const intensity = this.peakIntensity * envelope * pulse;

    for (const material of [this.particleMaterial, this.coreMaterial]) {
      material.uniforms.uTime.value = this.spin;
      material.uniforms.uProgress.value = eased;
      material.uniforms.uIntensity.value = intensity;
    }
    this.particleMaterial.uniforms.uPointScale.value = pointScale;

    this.points.visible = intensity > 0.004;
    this.core.visible = intensity > 0.004;

    // Floor glow grows with the funnel.
    const glowScale = this.baseRadius * (1.4 + 1.6 * easeOutCubic(build));
    this.baseGlow.scale.set(glowScale, 1, glowScale);
    this.baseGlowMaterial.opacity = intensity * 0.8;

    // Shockwave ring sweeps outward while the vortex builds, then rides it out.
    const ringT = clamp(build, 0, 1);
    this.ring.scale.setScalar(0.42 + easeOutCubic(ringT) * 2.5 * (this.baseRadius / 1.08));
    this.ringMaterial.opacity =
      intensity * clamp(ringT / 0.12, 0, 1) * (0.95 - 0.45 * ringT);
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.group.removeFromParent();
  }
}
