import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { SANTA_SOURCE_HEIGHT, clamp } from '../config';
import {
  easeInCubic,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
} from './cameraMath';
import { FaceRig } from './FaceRig';
import {
  createExclamationTexture,
  createSoftShadowTexture,
} from './proceduralTextures';

export type SantaState = 'hidden' | 'appear' | 'idle' | 'startled' | 'casting' | 'gone';

type Keyframe = readonly [time: number, value: number];

/** Suspicious "checking the room" look cycle, looped every 10 seconds. */
const HEAD_YAW_KEYS: readonly Keyframe[] = [
  [0.0, 0.0],
  [0.75, 0.52],
  [2.9, 0.56],
  [3.65, 0.08],
  [4.35, -0.55],
  [6.35, -0.58],
  [7.05, -0.05],
  [7.9, 0.3],
  [9.0, 0.12],
  [10.0, 0.0],
];

/** Backwards hop distance of the startled beat (root-local metres, before height scale). */
const STARTLE_BACKSTEP = 0.16;
/** How high he levitates while the snow vortex lifts him off the floor. */
const CAST_LIFT = 0.36;
/** Rest height of the startled "!" bubble: just above the hat, below the top of the frame. */
const EXCLAMATION_Y = 1.98;
const EXCLAMATION_X = 0.3;

function sampleKeys(keys: readonly Keyframe[], time: number): number {
  const period = keys[keys.length - 1][0];
  const t = ((time % period) + period) % period;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const span = b[0] - a[0];
      const raw = span <= 0 ? 1 : (t - a[0]) / span;
      const smooth = raw * raw * (3 - 2 * raw);
      return a[1] + (b[1] - a[1]) * smooth;
    }
  }
  return 0;
}

interface RestTransform {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

/**
 * Owns the rigged Santa model: placement transform, calibrated physical height,
 * procedural idle/startled/casting poses, facial expressions and the
 * exclamation bubble + contact shadow.
 */
export class SantaController {
  /** World placement transform (height scale, yaw). */
  readonly root = new THREE.Group();
  /** Local animation transform: appear pop, startle hop and casting levitation. */
  readonly motion = new THREE.Group();

  private readonly model: THREE.Object3D;
  private readonly bones = new Map<string, THREE.Bone>();
  private readonly rest = new Map<string, RestTransform>();
  /** Measured height of the source mesh so `setHeight` is exact for this asset. */
  private readonly sourceHeight: number;

  private readonly face: FaceRig;
  private readonly blobShadow: THREE.Mesh;
  private readonly blobMaterial: THREE.MeshBasicMaterial;

  private readonly exclamation: THREE.Sprite;
  private readonly exclamationMaterial: THREE.SpriteMaterial;

  private readonly disposables: Array<{ dispose(): void }> = [];

  private state: SantaState = 'hidden';
  private stateTime = 0;
  private idleTime = 0;
  private heightMeters = SANTA_SOURCE_HEIGHT;
  private startledDuration = 1.3;
  private castDuration = 3;
  private baseYaw = 0;

  constructor(gltf: GLTF) {
    this.root.name = 'SantaRoot';
    this.motion.name = 'SantaMotion';
    this.model = gltf.scene;
    this.model.name = 'SantaModel';
    this.motion.add(this.model);
    this.root.add(this.motion);
    this.root.visible = false;

    this.model.traverse((object) => {
      if ((object as THREE.Bone).isBone) this.captureBones(object as THREE.Bone);
    });

    // Cache rest transforms for every bone (including non-deforming helpers).
    this.model.traverse((object) => {
      if ((object as THREE.Bone).isBone) {
        const bone = object as THREE.Bone;
        this.rest.set(bone.uuid, {
          position: bone.position.clone(),
          quaternion: bone.quaternion.clone(),
          scale: bone.scale.clone(),
        });
      }
    });

    const materialIds = new Set<string>();
    this.model.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) {
        const mesh = object as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        mesh.frustumCulled = false;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) {
          if (!material || materialIds.has(material.uuid)) continue;
          materialIds.add(material.uuid);
          if ((material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            const standard = material as THREE.MeshStandardMaterial;
            standard.envMapIntensity = 0.82;
            standard.needsUpdate = true;
          }
        }
      }
    });

    // Calibrate the physical height against the actual rest-pose mesh bounds
    // instead of trusting a hardcoded number. Falls back to the nominal height
    // if the bounds are degenerate.
    this.model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(this.model);
    const measured = bounds.max.y - bounds.min.y;
    this.sourceHeight =
      Number.isFinite(measured) && measured > 1.2 && measured < 2.4
        ? measured
        : SANTA_SOURCE_HEIGHT;

    // Soft contact shadow directly under the boots.
    const shadowTex = createSoftShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(1.55, 1.32);
    shadowGeo.rotateX(-Math.PI / 2);
    this.blobMaterial = new THREE.MeshBasicMaterial({
      map: shadowTex,
      color: 0x000000,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    this.blobShadow = new THREE.Mesh(shadowGeo, this.blobMaterial);
    this.blobShadow.position.y = 0.012;
    this.blobShadow.renderOrder = 1;
    this.root.add(this.blobShadow);
    this.disposables.push(shadowTex, shadowGeo, this.blobMaterial);

    // Startled "!" that pops above his head.
    const exTex = createExclamationTexture();
    this.exclamationMaterial = new THREE.SpriteMaterial({
      map: exTex,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.exclamation = new THREE.Sprite(this.exclamationMaterial);
    this.exclamation.position.set(EXCLAMATION_X, EXCLAMATION_Y, 0.08);
    this.exclamation.scale.setScalar(0.001);
    this.exclamation.visible = false;
    this.exclamation.renderOrder = 70;
    this.motion.add(this.exclamation);
    this.disposables.push(exTex, this.exclamationMaterial);

    this.resetBonesPose();

    // Facial decals follow the Head bone; created last so the material pass
    // above only touches the model's own meshes.
    this.face = new FaceRig(this.model, this.bones.get('Head'));
  }

  private captureBones(bone: THREE.Bone): void {
    this.bones.set(bone.name, bone);
  }

  getState(): SantaState {
    return this.state;
  }

  getHeight(): number {
    return this.heightMeters;
  }

  /** Measured scale of the unmodified source model (metres). */
  getSourceHeight(): number {
    return this.sourceHeight;
  }

  getRoot(): THREE.Group {
    return this.root;
  }

  /** Changes physical height within a realistic 1.70–1.90 m range. */
  setHeight(height: number): void {
    this.heightMeters = height;
    // The source GLB measures ~1.80 m from boot soles to the tip of the hat,
    // so height / sourceHeight makes the rendered figure match the chosen value.
    this.root.scale.setScalar(height / this.sourceHeight);
  }

  setYaw(yaw: number, instant = false): void {
    this.baseYaw = yaw;
    if (instant) this.root.rotation.y = yaw;
  }

  getBaseYaw(): number {
    return this.baseYaw;
  }

  /** Places Santa at a floor position, facing `yaw`, with a magical pop-in. */
  place(x: number, z: number, yaw: number, animate = true, floorY = 0): void {
    this.resetBonesPose();
    this.face.reset();
    this.root.position.set(x, floorY, z);
    this.root.rotation.set(0, yaw, 0);
    this.baseYaw = yaw;
    this.motion.position.set(0, 0, 0);
    this.motion.rotation.set(0, 0, 0);
    this.motion.scale.setScalar(1);
    this.root.visible = true;
    this.root.updateMatrixWorld(true);
    this.exclamation.visible = false;
    this.exclamationMaterial.opacity = 0;
    this.blobMaterial.opacity = animate ? 0 : 0.55;
    this.setHeight(this.heightMeters);
    this.idleTime = 0;
    this.stateTime = 0;
    if (animate) {
      this.state = 'appear';
      // Start already showing the idle silhouette; the pop is animated in update().
      this.applyIdlePose(0);
    } else {
      this.state = 'idle';
      this.applyIdlePose(0);
    }
  }

  /** Begins the idle "looking around" behaviour without resetting placement. */
  startIdle(): void {
    if (this.state === 'hidden' || this.state === 'gone') return;
    this.resetBonesPose();
    this.face.reset();
    this.motion.position.set(0, 0, 0);
    this.motion.rotation.set(0, 0, 0);
    this.motion.scale.setScalar(1);
    this.root.rotation.y = this.baseYaw;
    this.state = 'idle';
    this.stateTime = 0;
    this.applyIdlePose(this.idleTime);
  }

  /** Snaps into the startled pose (arms up, hop back, wide eyes) and shows the "!" pop. */
  startStartled(duration: number): void {
    this.resetBonesPose();
    this.face.setExpression('startled');
    this.startledDuration = duration;
    this.state = 'startled';
    this.stateTime = 0;
    this.motion.scale.setScalar(1);
    this.exclamation.visible = true;
    this.exclamationMaterial.opacity = 0;
    this.exclamation.scale.setScalar(0.001);
    this.blobMaterial.opacity = 0.55;
  }

  /**
   * Begins the snow-vortex spell: he faces the camera, conjures the storm and
   * spirals up into it. The engine runs the vortex particles in sync.
   */
  startCasting(duration: number): void {
    this.resetBonesPose();
    this.face.setExpression('casting');
    this.exclamation.visible = false;
    this.exclamationMaterial.opacity = 0;
    this.castDuration = Math.max(0.3, duration);
    this.motion.position.set(0, 0, -STARTLE_BACKSTEP);
    this.motion.rotation.set(0, 0, 0);
    this.motion.scale.setScalar(1);
    this.blobMaterial.opacity = 0.55;
    this.state = 'casting';
    this.stateTime = 0;
    this.applyCastingPose(0);
  }

  /** Hides the character when he disappears in the snow vortex. */
  vanish(): void {
    this.state = 'gone';
    this.root.visible = false;
    this.exclamation.visible = false;
  }

  hide(): void {
    this.state = 'hidden';
    this.root.visible = false;
    this.exclamation.visible = false;
    this.resetBonesPose();
    this.face.reset();
  }

  update(dt: number): void {
    switch (this.state) {
      case 'appear': {
        this.stateTime += dt;
        this.idleTime += dt;
        const duration = 0.62;
        const raw = Math.min(1, this.stateTime / duration);
        const scale = 0.76 + 0.24 * easeOutBack(raw, 1.35);
        this.motion.scale.setScalar(scale);
        this.motion.rotation.z = -0.045 * (1 - easeOutCubic(raw));
        this.blobMaterial.opacity = 0.55 * easeOutCubic(raw);
        this.applyIdlePose(this.idleTime);
        this.face.update(dt);
        if (raw >= 1) {
          this.state = 'idle';
          this.motion.scale.setScalar(1);
          this.motion.rotation.z = 0;
        }
        break;
      }
      case 'idle': {
        this.stateTime += dt;
        this.idleTime += dt;
        this.motion.position.set(0, 0, 0);
        this.motion.rotation.set(0, 0, 0);
        this.motion.scale.setScalar(1);
        this.blobMaterial.opacity = 0.55;
        this.applyIdlePose(this.idleTime);
        this.face.update(dt);
        break;
      }
      case 'startled': {
        this.stateTime += dt;
        this.applyStartledPose(this.stateTime);
        this.face.update(dt);
        break;
      }
      case 'casting': {
        this.stateTime += dt;
        this.applyCastingPose(this.stateTime);
        this.face.update(dt);
        break;
      }
      case 'gone':
      case 'hidden':
      default:
        break;
    }
  }

  private resetBonesPose(): void {
    for (const bone of this.bones.values()) {
      const rest = this.rest.get(bone.uuid);
      if (!rest) continue;
      bone.position.copy(rest.position);
      bone.quaternion.copy(rest.quaternion);
      bone.scale.copy(rest.scale);
    }
  }

  /** Adds a rotation offset relative to the bone's rest pose. */
  private addRot(name: string, x: number, y: number, z: number): void {
    const bone = this.bones.get(name);
    if (!bone) return;
    _euler.set(x, y, z, 'XYZ');
    _quat.setFromEuler(_euler);
    bone.quaternion.multiply(_quat);
  }

  private applyIdlePose(time: number): void {
    this.resetBonesPose();

    const breathe = Math.sin(time * 1.45);
    const slowSway = Math.sin(time * 0.72);
    const headYaw = sampleKeys(HEAD_YAW_KEYS, time);
    const headNod = Math.sin(time * 0.9 + 0.5) * 0.035;

    this.addRot('Spine', 0.012 + 0.016 * breathe, headYaw * 0.1, 0.012 * slowSway);
    this.addRot('Spine01', 0.008 * breathe, headYaw * 0.1, 0);
    this.addRot('Spine02', 0.007 * breathe, headYaw * 0.08, 0);
    this.addRot('Head', -0.022 + headNod, headYaw, 0.028 * Math.sin(time * 0.6 + 0.8));
    this.addRot('LeftArm', 0.03 + 0.025 * breathe, 0.03 * slowSway, -0.02);
    this.addRot('RightArm', -0.025 + 0.025 * breathe, 0.03 * slowSway, 0.02);
    this.addRot('LeftForeArm', 0.05 + 0.02 * headYaw, 0, 0);
    this.addRot('RightForeArm', 0.05 - 0.02 * headYaw, 0, 0);

    // Subtle weight shift of the whole body while keeping feet planted.
    this.motion.position.x = 0.018 * Math.sin(time * 0.52);
    this.motion.rotation.z = 0.009 * slowSway;
  }

  private applyStartledPose(t: number): void {
    this.resetBonesPose();

    const enter = Math.min(1, t / 0.13);
    const pop = easeOutBack(enter, 2.1);
    const panic = Math.min(1, Math.max(0, (t - (this.startledDuration - 0.26)) / 0.26));
    const k = pop * (1 - 0.72 * panic);
    const tremble = Math.sin(t * 44) * Math.exp(-t * 2.6) * k;

    this.addRot('Spine', -0.22 * k, 0.02 * k, 0.035 * tremble);
    this.addRot('Spine01', -0.08 * k, 0, 0);
    this.addRot('Spine02', -0.06 * k, 0, 0);
    this.addRot('Head', -0.24 * k, 0.03 * k, -0.05 * k + 0.02 * tremble);
    this.addRot('LeftArm', 0.32 * k, -0.12 * k, 2.18 * k);
    this.addRot('RightArm', 0.32 * k, 0.12 * k, -2.18 * k);
    this.addRot('LeftForeArm', 0.25 * k, 0, 0);
    this.addRot('RightForeArm', 0.25 * k, 0, 0);
    this.addRot('LeftUpLeg', 0.06 * k, 0, 0);
    this.addRot('RightUpLeg', 0.06 * k, 0, 0);
    this.addRot('LeftLeg', -0.1 * k, 0, 0);
    this.addRot('RightLeg', -0.1 * k, 0, 0);

    // Hop backwards (away from the camera) and land again.
    const hopT = Math.min(1, Math.max(0, (t - 0.05) / 0.42));
    const hop = Math.sin(hopT * Math.PI) * 0.15;
    const landT = Math.min(1, Math.max(0, (t - 0.46) / 0.22));
    const land = Math.sin(landT * Math.PI) * 0.035;
    const backstep = easeOutCubic(Math.min(1, t / 0.34)) * STARTLE_BACKSTEP;
    this.motion.position.set(0, hop - land, -backstep);
    this.motion.rotation.z = 0.028 * tremble * (1 - panic);
    this.motion.rotation.x = 0;

    // "!" pop above his head, sized to stay fully inside the frame.
    const exRaw = Math.min(1, t / 0.18);
    const exScale = 0.5 * easeOutBack(exRaw, 2.4);
    const fadeStart = this.startledDuration - 0.22;
    const exFade = t > fadeStart ? Math.max(0, 1 - (t - fadeStart) / 0.22) : 1;
    this.exclamation.scale.setScalar(Math.max(0.001, exScale));
    this.exclamation.position.y = EXCLAMATION_Y + 0.03 * Math.sin(t * 7);
    this.exclamationMaterial.opacity = exRaw > 0 ? exFade : 0;
    this.exclamation.visible = exFade > 0.01;
  }

  /**
   * Snow-vortex spell. He steps back to his spot, raises both hands to conduct
   * the swirling storm, speaks the incantation while the vortex lifts him off
   * the floor, spins faster and faster and finally dissolves into it.
   */
  private applyCastingPose(t: number): void {
    this.resetBonesPose();

    const p = clamp(t / this.castDuration, 0, 1);
    const stepBack = 1 - easeOutCubic(clamp(p / 0.2, 0, 1));
    const gather = easeOutCubic(clamp(p / 0.22, 0, 1));
    const raise = easeInOutCubic(clamp((p - 0.08) / 0.34, 0, 1));
    const lift = easeInOutCubic(clamp((p - 0.28) / 0.72, 0, 1));
    const spin = easeInCubic(clamp((p - 0.38) / 0.62, 0, 1));
    const collapse = easeInCubic(clamp((p - 0.84) / 0.16, 0, 1));

    const wave = t * 10.5;
    const stir = Math.sin(wave);
    const stir2 = Math.cos(t * 8.2 + 0.6);

    // The startled beat ends with his arms half-lowered (panic factor 0.72 of
    // the "hands up" pose). `start` blends from that exact pose into the spell
    // during the first ~20% of the cast so the handoff never snaps.
    const start = 1 - gather;

    // Arms: sweep wide into a spell-casting circle, then rise overhead while
    // reaching toward the vortex and stirring it with both hands.
    const armZ = 0.61 * start + 1.22 * gather + 0.82 * raise + 0.1 * Math.sin(wave * 0.5) * gather;
    const armX = 0.09 * start + 0.22 * gather;
    const swing = 0.2 * gather;
    this.addRot(
      'LeftArm',
      armX,
      -0.0336 * start - (swing + 0.16 * stir * gather),
      armZ + 0.14 * stir * gather,
    );
    this.addRot(
      'RightArm',
      armX,
      0.0336 * start + (swing - 0.16 * stir * gather),
      -(armZ - 0.14 * stir * gather),
    );
    this.addRot(
      'LeftForeArm',
      0.07 * start + gather * (-0.32 - 0.26 * raise + 0.15 * Math.sin(wave + 1.2)),
      0,
      0.12 * raise,
    );
    this.addRot(
      'RightForeArm',
      0.07 * start + gather * (-0.32 - 0.26 * raise + 0.15 * Math.sin(wave + 1.2 + Math.PI)),
      0,
      -0.12 * raise,
    );
    this.addRot('LeftHand', 0.2 * stir * gather, 0.25 * stir2 * gather, 0.2 * stir2 * gather);
    this.addRot('RightHand', -0.2 * stir * gather, -0.25 * stir2 * gather, 0.2 * stir2 * gather);

    // Torso and head: leans back as the storm gathers, chin tucked at the end.
    this.addRot(
      'Spine',
      -0.0616 * start + gather * (-0.1 * raise + 0.12 * collapse),
      0.0056 * start + 0.06 * stir * gather,
      0.03 * stir2 * gather,
    );
    this.addRot(
      'Spine01',
      -0.0224 * start + gather * (-0.05 * raise + 0.05 * collapse),
      0,
      0,
    );
    this.addRot(
      'Spine02',
      -0.0168 * start + gather * (-0.035 * raise + 0.04 * collapse),
      0,
      0,
    );
    this.addRot('neck', 0.02 * raise, 0, 0);
    this.addRot(
      'Head',
      -0.0672 * start + gather * (-0.14 * raise + 0.16 * collapse),
      0.0084 * start + 0.05 * stir2 * gather,
      -0.014 * start + 0.04 * stir * gather,
    );

    // Legs relax and dangle a little once he leaves the floor.
    this.addRot('LeftUpLeg', 0.0168 * start + 0.07 * lift, 0, 0.03 * lift);
    this.addRot('RightUpLeg', 0.0168 * start + 0.09 * lift, 0, -0.03 * lift);
    this.addRot('LeftLeg', -0.028 * start - 0.22 * lift, 0, 0);
    this.addRot('RightLeg', -0.028 * start - 0.16 * lift, 0, 0);
    this.addRot('LeftFoot', 0.2 * lift, 0, 0);
    this.addRot('RightFoot', 0.16 * lift, 0, 0);

    // Whole-body motion: bounce back into place, levitate, spin up, shrink into the vortex.
    const bob = 0.035 * Math.sin(t * 5.4) * raise * (1 - collapse);
    this.motion.position.set(
      0.02 * Math.sin(t * 4.1) * raise * (1 - collapse),
      lift * CAST_LIFT + bob,
      -STARTLE_BACKSTEP * stepBack,
    );
    this.motion.rotation.set(0, spin * Math.PI * 2 * 1.65, 0.045 * stir2 * raise + 0.2 * collapse);
    this.motion.scale.setScalar(Math.max(0.08, 1 - 0.92 * collapse));

    this.blobMaterial.opacity = 0.55 * (1 - 0.82 * lift) * (1 - collapse);
  }

  /** Frees only the resources created by this controller; the cached GLTF stays reusable. */
  dispose(): void {
    this.face.dispose();
    this.model.removeFromParent();
    this.blobShadow.removeFromParent();
    this.exclamation.removeFromParent();
    for (const item of this.disposables) item.dispose();
    this.root.removeFromParent();
  }
}

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
