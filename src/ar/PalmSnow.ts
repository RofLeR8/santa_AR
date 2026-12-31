import * as THREE from 'three';
import { createRadialTexture } from './proceduralTextures';

const particleVertex = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uPointScale;
  uniform vec3 uOrigin;

  attribute vec3 aSeed;   // x: angle, y: radial factor, z: life offset
  attribute float aSpeed;
  attribute float aSize;
  attribute float aKind;

  varying float vAlpha;
  varying float vKind;
  varying float vTwinkle;

  void main() {
    // life 0 = just conjured high above the palm, 1 = melting at the palm.
    float life = fract(aSeed.z + uTime * aSpeed * 0.34);
    float fall = 1.0 - life;

    float spread = 0.028 + 0.13 * pow(fall, 0.82);
    float angle = aSeed.x + uTime * (1.05 + 0.8 * aSeed.y) + fall * 2.4;
    float radial = spread * (0.32 + 0.68 * aSeed.y);

    vec3 p = uOrigin;
    p.x += cos(angle) * radial;
    p.z += sin(angle) * radial;
    p.y += 0.018 + fall * (0.2 + 0.17 * aSeed.y) + 0.02 * sin(angle * 2.0 + uTime * 2.4);

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float fadeIn = smoothstep(0.0, 0.12, life);
    float fadeOut = 1.0 - smoothstep(0.8, 1.0, life);
    float twinkle = 0.6 + 0.4 * sin(uTime * (4.2 + aSpeed * 4.0) + aSeed.x * 19.0);
    vTwinkle = twinkle;
    vAlpha = uIntensity * fadeIn * fadeOut * (0.5 + 0.5 * twinkle);
    vKind = aKind;

    float perspective = clamp(6.5 / max(0.7, -mvPosition.z), 0.5, 3.0);
    gl_PointSize = aSize * uPointScale * perspective * (0.7 + 0.3 * uIntensity);
  }
`;

const particleFragment = /* glsl */ `
  precision highp float;

  varying float vAlpha;
  varying float vKind;
  varying float vTwinkle;

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);

    float alpha;
    vec3 color;

    if (vKind < 0.24) {
      // Golden four-pointed sparkle.
      float cross = max(
        exp(-abs(p.x) * 32.0) * exp(-abs(p.y) * 6.5),
        exp(-abs(p.y) * 32.0) * exp(-abs(p.x) * 6.5)
      );
      float core = smoothstep(0.17, 0.0, d);
      alpha = clamp(cross * 1.3 + core, 0.0, 1.0) * vAlpha * (0.65 + 0.35 * vTwinkle);
      color = vec3(1.0, 0.83, 0.5);
    } else {
      // Tiny six-armed snowflake with a bright core.
      float core = smoothstep(0.44, 0.03, d);
      float arms = max(
        exp(-abs(p.x) * 34.0) * exp(-abs(p.y) * 7.0),
        exp(-abs(p.y) * 34.0) * exp(-abs(p.x) * 7.0)
      );
      float diag = max(
        exp(-abs(p.x - p.y) * 42.0) * exp(-abs(p.x + p.y) * 9.0),
        exp(-abs(p.x + p.y) * 42.0) * exp(-abs(p.x - p.y) * 9.0)
      );
      alpha = clamp(core * 0.85 + (arms + diag * 0.6) * 0.52, 0.0, 1.0) * vAlpha;
      color = vec3(0.84, 0.94, 1.0);
    }

    if (alpha < 0.012) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

/**
 * Tiny snowfall that Santa conjures above his open palm during the
 * "snow" observation activity. The emitter lives in Santa's root-local space
 * so the flakes follow his hand while the whole figure is scaled/rotated.
 */
export class PalmSnow {
  readonly group = new THREE.Group();

  private readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.BufferGeometry;
  private readonly glow: THREE.Sprite;
  private readonly glowMaterial: THREE.SpriteMaterial;
  private readonly disposables: Array<{ dispose(): void }> = [];

  private level = 0;
  private target = 0;
  private time = 0;
  private readonly origin = new THREE.Vector3();

  constructor(count = 64, seed = 0x5f10a9) {
    this.group.name = 'PalmSnow';
    this.group.visible = false;

    this.geometry = new THREE.BufferGeometry();
    let state = seed >>> 0;
    const random = () => {
      state += 0x6d2b79f5;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    const kinds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      seeds[i * 3] = random() * Math.PI * 2;
      seeds[i * 3 + 1] = Math.pow(random(), 0.8);
      seeds[i * 3 + 2] = random();
      speeds[i] = 0.72 + random() * 0.66;
      const sparkle = random() < 0.22;
      kinds[i] = sparkle ? 1 : 0;
      sizes[i] = (sparkle ? 11 + random() * 9 : 7 + random() * 9) * 1.05;
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    this.geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.geometry.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uPointScale: { value: 1 },
        uOrigin: { value: new THREE.Vector3() },
      },
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 22;
    this.group.add(this.points);

    const glowTexture = createRadialTexture(
      [
        [0, 'rgba(220, 244, 255, 0.65)'],
        [0.35, 'rgba(150, 210, 255, 0.3)'],
        [0.7, 'rgba(100, 170, 255, 0.1)'],
        [1, 'rgba(100, 170, 255, 0)'],
      ],
      128,
    );
    this.glowMaterial = new THREE.SpriteMaterial({
      map: glowTexture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.glow = new THREE.Sprite(this.glowMaterial);
    this.glow.scale.setScalar(0.34);
    this.glow.renderOrder = 20;
    this.group.add(this.glow);

    this.disposables.push(
      this.geometry,
      this.material,
      glowTexture,
      this.glowMaterial,
    );
  }

  /** Starts fading the little snowfall in. */
  trigger(): void {
    this.target = 1;
  }

  /** Fades the snowfall out. */
  stop(): void {
    this.target = 0;
  }

  /** Instantly hides the effect (new round, tune, hide). */
  reset(): void {
    this.target = 0;
    this.level = 0;
    this.material.uniforms.uIntensity.value = 0;
    this.glowMaterial.opacity = 0;
    this.group.visible = false;
  }

  /** Sets the emitter position in the parent's (Santa root) local space. */
  setOrigin(x: number, y: number, z: number): void {
    this.origin.set(x, y, z);
    this.material.uniforms.uOrigin.value.copy(this.origin);
    this.glow.position.set(x, y, z);
  }

  update(dt: number, pointScale: number): void {
    this.level += (this.target - this.level) * (1 - Math.exp(-5.5 * dt));
    if (this.target === 0 && this.level < 0.01) this.level = 0;
    const visible = this.level > 0.01;
    this.group.visible = visible;
    if (!visible) return;

    this.time += dt * (0.45 + 0.55 * this.level);
    this.material.uniforms.uTime.value = this.time;
    this.material.uniforms.uIntensity.value = this.level;
    this.material.uniforms.uPointScale.value = pointScale;
    this.glowMaterial.opacity = this.level * 0.42;
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.group.removeFromParent();
  }
}
