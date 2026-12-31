import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { SANTA_SOURCE_HEIGHT } from '../config';
import { easeOutBack, easeOutCubic, lerpAngle } from './cameraMath';
import {
  createExclamationTexture,
  createSoftShadowTexture,
} from './proceduralTextures';

export type SantaState = 'hidden' | 'appear' | 'idle' | 'startled' | 'fleeing' | 'gone';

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
 * Owns the rigged Santa model: placement transform, physical height, procedural
 * idle/startle poses and the baked run clip.
 */
export class SantaController {
  /** World placement transform (height scale, yaw, flee translation). */
  readonly root = new THREE.Group();
  /** Local animation transform: appear pop, startle hop and back-step. */
  readonly motion = new THREE.Group();

  private readonly model: THREE.Object3D;
  private readonly bones = new Map<string, THREE.Bone>();
  private readonly rest = new Map<string, RestTransform>();
  private readonly mixer: THREE.AnimationMixer;
  private readonly runAction: THREE.AnimationAction | null;

  private readonly blobShadow: THREE.Mesh;
  private readonly blobMaterial: THREE.MeshBasicMaterial;

  private readonly exclamation: THREE.Sprite;
  private readonly exclamationMaterial: THREE.SpriteMaterial;

  private readonly disposables: Array<{ dispose(): void }> = [];

  private state: SantaState = 'hidden';
  private stateTime = 0;
  private idleTime = 0;
  private heightMeters = 1.8;
  private startledDuration = 1.3;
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

    this.mixer = new THREE.AnimationMixer(this.model);
    const runClip =
      THREE.AnimationClip.findByName(gltf.animations, 'run') ??
      gltf.animations.find((clip) => clip.name.toLowerCase().includes('run'));
    this.runAction = runClip ? this.mixer.clipAction(runClip) : null;
    if (this.runAction) {
      this.runAction.setLoop(THREE.LoopRepeat, Infinity);
      this.runAction.clampWhenFinished = false;
      this.runAction.timeScale = 1.35;
    }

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
    this.exclamation.position.set(0.36, 2.12, 0.08);
    this.exclamation.scale.setScalar(0.001);
    this.exclamation.visible = false;
    this.exclamation.renderOrder = 70;
    this.motion.add(this.exclamation);
    this.disposables.push(exTex, this.exclamationMaterial);

    this.resetBonesPose();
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

  getRoot(): THREE.Group {
    return this.root;
  }

  /** Changes physical height within a realistic 1.70–1.90 m range. */
  setHeight(height: number): void {
    this.heightMeters = height;
    this.root.scale.setScalar(height / SANTA_SOURCE_HEIGHT);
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
    this.stopActions();
    this.resetBonesPose();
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
    this.stopActions();
    this.resetBonesPose();
    this.motion.position.set(0, 0, 0);
    this.motion.rotation.set(0, 0, 0);
    this.motion.scale.setScalar(1);
    this.root.rotation.y = this.baseYaw;
    this.state = 'idle';
    this.stateTime = 0;
    this.applyIdlePose(this.idleTime);
  }

  /** Snaps into the startled pose (arms up, hop back) and shows the "!" pop. */
  startStartled(duration: number): void {
    this.stopActions();
    this.resetBonesPose();
    this.startledDuration = duration;
    this.state = 'startled';
    this.stateTime = 0;
    this.motion.scale.setScalar(1);
    this.exclamation.visible = true;
    this.exclamationMaterial.opacity = 0;
    this.exclamation.scale.setScalar(0.001);
    this.blobMaterial.opacity = 0.55;
  }

  /** Starts the baked run clip. Engine supplies movement direction each frame. */
  startFleeing(): void {
    this.stopActions();
    this.resetBonesPose();
    this.exclamation.visible = false;
    this.exclamationMaterial.opacity = 0;
    this.motion.position.set(0, 0, 0);
    this.motion.rotation.set(0, 0, 0);
    this.motion.scale.setScalar(1);
    this.state = 'fleeing';
    this.stateTime = 0;
    if (this.runAction) {
      this.runAction.reset();
      this.runAction.setEffectiveWeight(1);
      this.runAction.setEffectiveTimeScale(1.35);
      this.runAction.play();
      this.mixer.update(0);
    }
  }

  /** Updates yaw while fleeing so he turns away from the camera smoothly. */
  updateFleeYaw(dt: number, targetYaw: number): void {
    const factor = 1 - Math.exp(-11 * dt);
    this.root.rotation.y = lerpAngle(this.root.rotation.y, targetYaw, factor);
  }

  /** Hides the character when he disappears in a swirl of snow. */
  vanish(): void {
    this.state = 'gone';
    this.stopActions();
    this.root.visible = false;
    this.exclamation.visible = false;
  }

  hide(): void {
    this.state = 'hidden';
    this.stopActions();
    this.root.visible = false;
    this.exclamation.visible = false;
    this.resetBonesPose();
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
        break;
      }
      case 'startled': {
        this.stateTime += dt;
        this.applyStartledPose(this.stateTime);
        break;
      }
      case 'fleeing': {
        this.stateTime += dt;
        this.mixer.update(dt);
        this.blobMaterial.opacity = 0.42;
        break;
      }
      case 'gone':
      case 'hidden':
      default:
        break;
    }
  }

  private stopActions(): void {
    if (this.runAction) this.runAction.stop();
    this.mixer.stopAllAction();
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
    const backstep = easeOutCubic(Math.min(1, t / 0.34)) * 0.2;
    this.motion.position.set(0, hop - land, -backstep);
    this.motion.rotation.z = 0.028 * tremble * (1 - panic);
    this.motion.rotation.x = 0;

    // "!" pop above his head.
    const exRaw = Math.min(1, t / 0.18);
    const exScale = 0.6 * easeOutBack(exRaw, 2.4);
    const fadeStart = this.startledDuration - 0.22;
    const exFade =
      t > fadeStart ? Math.max(0, 1 - (t - fadeStart) / 0.22) : 1;
    this.exclamation.scale.setScalar(Math.max(0.001, exScale));
    this.exclamation.position.y = 2.12 + 0.045 * Math.sin(t * 7);
    this.exclamationMaterial.opacity = exRaw > 0 ? exFade : 0;
    this.exclamation.visible = exFade > 0.01;
  }

  /** Frees only the resources created by this controller; the cached GLTF stays reusable. */
  dispose(): void {
    this.stopActions();
    this.model.removeFromParent();
    this.blobShadow.removeFromParent();
    this.exclamation.removeFromParent();
    for (const item of this.disposables) item.dispose();
    this.root.removeFromParent();
  }
}

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
