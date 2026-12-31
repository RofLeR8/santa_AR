import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { SANTA_SOURCE_HEIGHT, SNAP_LEAD_SECONDS, clamp } from '../config';
import {
  easeInCubic,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
} from './cameraMath';
import { FaceRig } from './FaceRig';
import { PalmSnow } from './PalmSnow';
import { SantaProps } from './SantaProps';
import {
  createExclamationTexture,
  createSoftShadowTexture,
} from './proceduralTextures';
import type { ObservationActivity } from './types';
import { gazeForwardFromAngles } from './vision';

export type SantaState =
  | 'hidden'
  | 'appear'
  | 'idle'
  | 'observing'
  | 'startled'
  | 'casting'
  | 'gone';

type Keyframe = readonly [time: number, value: number];
type Vec3 = readonly [number, number, number];
/** Bone name → Euler offset added to the bone's rest rotation. */
type PoseMap = Record<string, Vec3>;

const ZERO: Vec3 = [0, 0, 0];

/** How long Santa takes to blend from one activity pose into the next. */
const ACTIVITY_BLEND_SECONDS = 0.5;
/** Horizontal sweep of his gaze during the "look" activity (radians). */
const SCAN_YAW = 0.24;

/** Pre-observation idle "checking the room" look cycle, looped every 10 seconds. */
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

function smoothstep(edge0: number, edge1: number, value: number): number {
  const raw = clamp((value - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return raw * raw * (3 - 2 * raw);
}

function blendPoses(from: PoseMap, to: PoseMap, t: number): PoseMap {
  const out: PoseMap = {};
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  for (const key of keys) {
    const a = from[key] ?? ZERO;
    const b = to[key] ?? ZERO;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    if (Math.abs(x) + Math.abs(y) + Math.abs(z) > 1e-6) out[key] = [x, y, z];
  }
  return out;
}

interface RestTransform {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

/**
 * Owns the rigged Santa model: placement transform, calibrated physical height,
 * procedural observation activities (beard scratch, laying out gifts, palm
 * snowfall, room-scanning glance), startled/finger-snap/casting poses, facial
 * expressions, props, effects and the exclamation bubble + contact shadow.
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
  private readonly props: SantaProps;
  private readonly palmSnow: PalmSnow;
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
  private castDuration = 3.6;
  private baseYaw = 0;

  // --- Observation activities --------------------------------------------
  private activity: ObservationActivity | null = null;
  private activityElapsed = 0;
  private activityDuration = 1;
  private fromPose: PoseMap = {};
  private currentPose: PoseMap = {};
  private blend = 1;
  private giftCycleCount = 1;
  private giftCycleLength = 1;
  private giftsLaidInActivity = 0;
  /** Head + torso rotation relative to the base facing, in radians. */
  private gazeYawOffset = 0;
  private gazePitchOffset = 0;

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
            // The full-resolution asset carries crisp fur and velvet detail in
            // its 2K normal/roughness maps: let the scene lights and IBL show it.
            standard.envMapIntensity = 1.02;
            standard.normalScale.set(1.15, 1.15);
            standard.needsUpdate = true;
            for (const texture of [
              standard.map,
              standard.normalMap,
              standard.roughnessMap,
              standard.metalnessMap,
            ]) {
              if (texture) texture.anisotropy = Math.max(texture.anisotropy, 8);
            }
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

    // Floor props (sack + laid-out gifts) live in root space so they stay
    // planted under his boots; the snow emitter follows his raised right palm.
    this.props = new SantaProps();
    this.root.add(this.props.group);
    this.palmSnow = new PalmSnow();
    this.motion.add(this.palmSnow.group);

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

  getActivity(): ObservationActivity | null {
    return this.activity;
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

  /** Current world-space direction of Santa's gaze (from his procedural pose). */
  getGazeDirection(out: THREE.Vector3): THREE.Vector3 {
    const yaw = this.baseYaw + this.gazeYawOffset;
    const pitch = -this.gazePitchOffset;
    return gazeForwardFromAngles(yaw, pitch, out);
  }

  /** World position of Santa's eyes (used as the origin of his field of view). */
  getEyePosition(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    const head = this.bones.get('Head');
    if (head) {
      head.getWorldPosition(out);
      // Head bone sits at the skull base; lift the eye line slightly.
      const scale = this.root.scale.y;
      out.y += 0.07 * scale;
      return out;
    }
    out.set(0, this.heightMeters * (1.593 / 1.8), 0);
    return this.root.localToWorld(out);
  }

  /** World position of his snapping right hand (for the snap sparkle). */
  getSnapPoint(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    const hand = this.bones.get('RightHand');
    if (!hand) {
      out.set(0, 1.45, 0.25);
      return this.root.localToWorld(out);
    }
    hand.getWorldPosition(out);
    out.y += 0.035;
    return out;
  }

  /** Places Santa at a floor position, facing `yaw`, with a magical pop-in. */
  place(x: number, z: number, yaw: number, animate = true, floorY = 0): void {
    this.resetBonesPose();
    this.face.reset();
    this.palmSnow.reset();
    this.props.reset();
    this.activity = null;
    this.fromPose = {};
    this.currentPose = {};
    this.gazeYawOffset = 0;
    this.gazePitchOffset = 0;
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
    this.palmSnow.reset();
    this.activity = null;
    this.fromPose = {};
    this.currentPose = {};
    this.gazeYawOffset = 0;
    this.gazePitchOffset = 0;
    this.motion.position.set(0, 0, 0);
    this.motion.rotation.set(0, 0, 0);
    this.motion.scale.setScalar(1);
    this.root.rotation.y = this.baseYaw;
    this.state = 'idle';
    this.stateTime = 0;
    this.applyIdlePose(this.idleTime);
  }

  /**
   * Enters the game's observation phase. Santa stays in this state, cycling
   * through activities, until the engine detects the camera in his field of
   * view — there is no timer here that could make him vanish on his own.
   */
  startObserving(activity: ObservationActivity, durationSeconds: number): void {
    if (this.state === 'hidden' || this.state === 'gone') return;
    this.root.rotation.y = this.baseYaw;
    this.motion.position.set(0, 0, 0);
    this.motion.rotation.set(0, 0, 0);
    this.motion.scale.setScalar(1);
    this.blobMaterial.opacity = 0.55;
    this.exclamation.visible = false;
    this.state = 'observing';
    this.stateTime = 0;
    this.face.reset();
    // First activity blends in from the relaxed standing pose. The engine
    // grants a short grace period so the camera is not "seen" while his head
    // is still lowering to the task.
    this.fromPose = {};
    this.currentPose = {};
    this.blend = 0;
    this.beginActivity(activity, durationSeconds);
  }

  /** Switches to another observation activity with a smooth 0.5 s blend. */
  setObservationActivity(activity: ObservationActivity, durationSeconds: number): void {
    if (this.state !== 'observing') return;
    this.fromPose = { ...this.currentPose };
    this.blend = 0;
    this.beginActivity(activity, durationSeconds);
  }

  private beginActivity(activity: ObservationActivity, durationSeconds: number): void {
    this.activity = activity;
    this.activityElapsed = 0;
    this.activityDuration = Math.max(0.2, durationSeconds);
    this.face.setExpression(activity === 'look' ? 'calm' : 'focused');
    if (activity !== 'snow') this.palmSnow.stop();
    if (activity === 'gifts') {
      // Between one and four gifts per activity, spaced evenly through it.
      this.giftCycleCount = clamp(Math.floor(this.activityDuration / 2.1), 1, 4);
      this.giftCycleLength = this.activityDuration / this.giftCycleCount;
      this.giftsLaidInActivity = 0;
    }
  }

  /** Snaps into the startled pose (arms up, hop back, wide eyes) and shows the "!" pop. */
  startStartled(duration: number): void {
    this.resetBonesPose();
    this.face.setExpression('startled');
    this.palmSnow.reset();
    this.activity = null;
    this.fromPose = {};
    this.currentPose = {};
    this.blend = 1;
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
   * Begins the finger-snap + snow-vortex spell. The first `SNAP_LEAD_SECONDS`
   * are a deliberate raise of his right hand, then the snap itself, and only
   * after it does the storm gather and lift him off the floor.
   */
  startCasting(duration: number): void {
    this.resetBonesPose();
    this.face.setExpression('casting');
    this.palmSnow.reset();
    this.activity = null;
    this.fromPose = {};
    this.currentPose = {};
    this.blend = 1;
    this.exclamation.visible = false;
    this.exclamationMaterial.opacity = 0;
    this.castDuration = Math.max(0.6, duration);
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
    this.palmSnow.reset();
    this.props.hide();
  }

  hide(): void {
    this.state = 'hidden';
    this.root.visible = false;
    this.exclamation.visible = false;
    this.palmSnow.reset();
    this.props.hide();
    this.activity = null;
    this.fromPose = {};
    this.currentPose = {};
    this.resetBonesPose();
    this.face.reset();
  }

  update(dt: number, pointScale = 1): void {
    this.props.update(dt);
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
      case 'observing': {
        this.stateTime += dt;
        this.activityElapsed += dt;
        this.applyObservingPose(dt, pointScale);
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

  // ======================================================================
  // Skeleton helpers
  // ======================================================================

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

  private applyPose(pose: PoseMap): void {
    for (const name in pose) {
      const offset = pose[name];
      this.addRot(name, offset[0], offset[1], offset[2]);
    }
  }

  /** Derives Santa's world-space gaze from the head + torso pose offsets. */
  private updateGazeFromPose(pose: PoseMap): void {
    const head = pose.Head ?? ZERO;
    const spine = pose.Spine ?? ZERO;
    const spine1 = pose.Spine01 ?? ZERO;
    const spine2 = pose.Spine02 ?? ZERO;
    this.gazeYawOffset = head[1] + 0.6 * (spine[1] + spine1[1] + spine2[1]);
    this.gazePitchOffset = clamp(
      head[0] + 0.5 * (spine[0] + spine1[0] + spine2[0]),
      -0.2,
      0.9,
    );
  }

  // ======================================================================
  // Observation activities
  // ======================================================================

  private applyObservingPose(dt: number, pointScale: number): void {
    if (!this.activity) return;
    const target = this.sampleActivityPose(
      this.activity,
      this.activityElapsed,
      this.activityDuration,
    );
    this.blend = Math.min(1, this.blend + dt / ACTIVITY_BLEND_SECONDS);
    const eased = this.blend * this.blend * (3 - 2 * this.blend);
    const pose = blendPoses(this.fromPose, target, eased);
    this.currentPose = pose;
    this.updateGazeFromPose(pose);

    this.resetBonesPose();
    this.applyPose(pose);

    // Gentle weight shift and breathing while his arms are busy.
    const slow = Math.sin(this.stateTime * 0.72);
    this.motion.position.set(0.01 * Math.sin(this.stateTime * 0.52), 0, 0);
    this.motion.rotation.set(0, 0, 0.006 * slow);
    this.motion.scale.setScalar(1);
    this.blobMaterial.opacity = 0.55;

    this.updateActivityProps(dt, pointScale);
  }

  private updateActivityProps(dt: number, pointScale: number): void {
    if (this.activity === 'snow') {
      if (this.activityElapsed > 0.28) this.palmSnow.trigger();
    } else {
      this.palmSnow.stop();
    }

    // Keep the little snowfall emitter glued to his open right palm.
    this.model.updateMatrixWorld(true);
    const hand = this.bones.get('RightHand');
    if (hand) {
      hand.getWorldPosition(_vec);
      this.motion.worldToLocal(_vec);
      _vec.y += 0.045;
      this.palmSnow.setOrigin(_vec.x, _vec.y, _vec.z);
    }
    this.palmSnow.update(dt, pointScale);

    if (this.activity === 'gifts') {
      const revealAt = (this.giftsLaidInActivity + 0.68) * this.giftCycleLength;
      if (
        this.giftsLaidInActivity < this.giftCycleCount &&
        this.activityElapsed >= revealAt
      ) {
        this.props.layNextGift();
        this.giftsLaidInActivity++;
      }
    }
  }

  private sampleActivityPose(
    activity: ObservationActivity,
    t: number,
    duration: number,
  ): PoseMap {
    switch (activity) {
      case 'beard':
        return this.beardPose(t);
      case 'gifts':
        return this.giftsPose(t, duration);
      case 'snow':
        return this.snowPose(t);
      case 'look':
      default:
        return this.lookPose(t, duration);
    }
  }

  /** Right hand gently scratches the beard while he studies the room floor. */
  private beardPose(t: number): PoseMap {
    const scratch = Math.sin(t * 6.4);
    const scratch2 = Math.sin(t * 12.8 + 0.6);
    const slow = Math.sin(t * 0.8);
    const breathe = Math.sin(t * 1.45);
    return {
      Spine: [0.1 + 0.012 * breathe, 0.03, 0.012 * slow],
      Spine01: [0.03, 0, 0],
      Spine02: [0.02, 0, 0],
      Head: [0.42 + 0.02 * Math.sin(t * 0.9), -0.03 + 0.02 * slow, 0.07 + 0.03 * slow],
      RightArm: [0.52 + 0.03 * scratch, 0.21, 0.75 + 0.03 * scratch2],
      RightForeArm: [1.6 + 0.085 * scratch, 0.55 + 0.05 * scratch2, 0.8 + 0.06 * scratch],
      RightHand: [0.06 * scratch2, 0.09 * scratch, 0.05 * scratch],
      LeftArm: [0.06 + 0.02 * breathe, 0.02 * slow, -0.05],
      LeftForeArm: [0.14, 0, 0],
      LeftHand: [0, 0, 0],
    };
  }

  /** Reaches into the burlap sack, lifts a gift and sets it on the floor. */
  private giftsPose(t: number, duration: number): PoseMap {
    const count = clamp(Math.floor(duration / 2.1), 1, 4);
    const cycleLength = duration / count;
    const u = ((t % cycleLength) + cycleLength) % cycleLength / cycleLength;

    const sackW = smoothstep(0.04, 0.22, u) * (1 - smoothstep(0.42, 0.58, u));
    const dropW = smoothstep(0.42, 0.58, u) * (1 - smoothstep(0.68, 0.86, u));
    const rummage = Math.sin(t * 11.5) * sackW;
    const dip = smoothstep(0.56, 0.68, u) * (1 - smoothstep(0.68, 0.86, u));
    const breathe = Math.sin(t * 1.4);

    // Baseline "bent over his work" stance keeps his gaze down even between
    // gifts, so the camera cannot wander into his field of view by accident.
    const baseSpineX = 0.18 + 0.012 * breathe;
    const baseHeadX = 0.38 + 0.015 * Math.sin(t * 0.9);

    return {
      Spine: [
        baseSpineX + 0.08 * sackW + 0.12 * dropW + 0.06 * dip,
        -0.16 * sackW + 0.1 * dropW,
        0.02 * sackW - 0.02 * dropW,
      ],
      Spine01: [0.05 + 0.03 * sackW + 0.03 * dropW, 0, 0],
      Spine02: [0.035 + 0.02 * sackW + 0.02 * dropW, 0, 0],
      Head: [
        baseHeadX + 0.04 * sackW + 0.05 * dropW + 0.04 * dip,
        -0.28 * sackW + 0.12 * dropW,
        0.04 * sackW - 0.03 * dropW,
      ],
      RightArm: [
        0.31 * sackW + 0.48 * dropW + 0.03 * rummage,
        0.07 * sackW + 0.09 * dropW,
        0.41 * sackW + 0.75 * dropW,
      ],
      RightForeArm: [
        -0.39 * sackW - 0.33 * dropW - 0.08 * rummage,
        -0.55 * sackW + 0.55 * dropW + 0.05 * rummage,
        -0.11 * sackW + 0.06 * dropW,
      ],
      RightHand: [0.12 * rummage, 0.16 * rummage, 0.08 * rummage],
      LeftArm: [0.1 + 0.02 * breathe, 0.05, -0.08 + 0.04 * sackW - 0.04 * dropW],
      LeftForeArm: [0.34 + 0.04 * rummage, 0, 0],
      LeftUpLeg: [0.05 * (sackW + dropW), 0, 0],
      RightUpLeg: [0.05 * (sackW + dropW), 0, 0],
      LeftLeg: [-0.07 * (sackW + dropW), 0, 0],
      RightLeg: [-0.07 * (sackW + dropW), 0, 0],
    };
  }

  /** Conjures a tiny snowfall above his open right palm and watches it melt. */
  private snowPose(t: number): PoseMap {
    const breathe = Math.sin(t * 1.4);
    const swirl = Math.sin(t * 1.9);
    const drift = Math.sin(t * 0.75 + 0.3);
    return {
      Spine: [0.1 + 0.012 * breathe, -0.02 + 0.015 * drift, 0.008 * swirl],
      Spine01: [0.03, 0, 0],
      Spine02: [0.02, 0, 0],
      Head: [0.43 + 0.02 * Math.sin(t * 0.9 + 0.4), -0.06 + 0.03 * drift, 0.04 + 0.02 * drift],
      RightArm: [0.9 + 0.015 * swirl, -0.3, 0.35],
      RightForeArm: [0.95 + 0.04 * Math.sin(t * 1.3), 0.02 * swirl, 0.35],
      RightHand: [-0.9, 0.06 * Math.sin(t * 2.1), 0.6 + 0.04 * drift],
      LeftArm: [0.1 + 0.02 * breathe, 0.05, -0.08],
      LeftForeArm: [0.34, 0, 0],
    };
  }

  /** Raises his gaze and slowly scans the room — the window to be noticed. */
  private lookPose(t: number, _duration: number): PoseMap {
    const sweep = Math.sin(t * 1.7 + 0.25);
    const slow = Math.sin(t * 0.9 + 0.6);
    const breathe = Math.sin(t * 1.45);
    const scanYaw = SCAN_YAW * sweep + 0.04 * Math.sin(t * 0.8 + 1);
    return {
      Spine: [0.012 + 0.012 * breathe, 0.03 * sweep, 0.012 * slow],
      Spine01: [0, 0.02 * sweep, 0],
      Spine02: [0, 0.02 * sweep, 0],
      Head: [-0.03 + 0.022 * Math.sin(t * 1.1), scanYaw, 0.028 * slow],
      LeftArm: [0.06 + 0.02 * breathe, 0.03 * sweep, -0.03],
      RightArm: [0.05 + 0.02 * breathe, 0.03 * sweep, 0.03],
      LeftForeArm: [0.16, 0, 0],
      RightForeArm: [0.16, 0, 0],
    };
  }

  // ======================================================================
  // Pre-observation idle, startled and casting poses
  // ======================================================================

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
   * Deliberate finger snap, followed by the snow-vortex spell. The first
   * `SNAP_LEAD_SECONDS` raise his right hand and coil the wrist; at the snap
   * the fingers flick, and immediately afterwards his arms sweep wide and
   * overhead, the vortex builds, he levitates, spins and dissolves into it.
   */
  private applyCastingPose(t: number): void {
    this.resetBonesPose();

    const total = this.castDuration;
    const snapLead = Math.min(SNAP_LEAD_SECONDS, total * 0.5);
    const postDur = Math.max(0.25, total - snapLead);
    const sinceSnap = t - snapLead;
    const post = clamp(Math.max(0, sinceSnap) / postDur, 0, 1);

    // Exact arm/torso state at the end of the startled beat (k = 1 - 0.72).
    const startleTail: PoseMap = {
      Spine: [-0.0616, 0.0056, 0],
      Spine01: [-0.0224, 0, 0],
      Spine02: [-0.0168, 0, 0],
      Head: [-0.0672, 0.0084, -0.014],
      LeftArm: [0.0896, -0.0336, 0.6104],
      RightArm: [0.0896, 0.0336, -0.6104],
      LeftForeArm: [0.07, 0, 0],
      RightForeArm: [0.07, 0, 0],
      LeftUpLeg: [0.0168, 0, 0],
      RightUpLeg: [0.0168, 0, 0],
      LeftLeg: [-0.028, 0, 0],
      RightLeg: [-0.028, 0, 0],
    };

    // Hand raised beside his face, fingers poised to snap.
    const snapReady: PoseMap = {
      Spine: [-0.03, 0, 0.01],
      Spine01: [-0.01, 0, 0],
      Spine02: [-0.008, 0, 0],
      Head: [-0.07, 0.035, 0.035],
      RightArm: [1.0, 0.1, -0.25],
      RightForeArm: [1.35, 0.2, 0.35],
      RightHand: [-0.15, 0.25, -0.15],
      LeftArm: [0.14, -0.04, 0.32],
      LeftForeArm: [0.16, 0, 0.04],
    };

    // Tiny anticipation coil right before the snap.
    const windup: PoseMap = {
      ...snapReady,
      Spine: [-0.05, -0.05, 0.015],
      Head: [-0.085, 0.02, 0.045],
      RightArm: [0.96, 0.13, -0.2],
      RightForeArm: [1.42, 0.26, 0.3],
      RightHand: [-0.05, 0.48, -0.32],
      LeftArm: [0.14, -0.04, 0.28],
    };

    // The snap itself: wrist flicks, arm punches forward, eyes flash icy.
    const snapStrike: PoseMap = {
      ...snapReady,
      Spine: [-0.02, 0.05, 0],
      Spine01: [0, 0, 0],
      Spine02: [0, 0, 0],
      Head: [-0.05, 0, 0],
      RightArm: [0.78, -0.02, -0.46],
      RightForeArm: [1.58, 0.02, 0.5],
      RightHand: [-0.45, -0.12, 0.18],
      LeftArm: [0.16, -0.05, 0.38],
      LeftForeArm: [0.2, 0, 0.05],
    };

    let pose: PoseMap;
    if (t < 0.42) {
      const raise = easeOutCubic(clamp(t / 0.42, 0, 1));
      pose = blendPoses(startleTail, snapReady, raise);
    } else if (t < snapLead) {
      const coil = easeInOutCubic(
        clamp((t - 0.42) / Math.max(0.06, snapLead - 0.42), 0, 1),
      );
      pose = blendPoses(snapReady, windup, coil);
    } else {
      const strike = easeOutCubic(clamp(sinceSnap / 0.085, 0, 1));
      const recoil = Math.exp(-sinceSnap * 7.5);
      const gather = easeOutCubic(clamp(post / 0.32, 0, 1));
      const base = blendPoses(windup, snapStrike, strike);
      const spell = this.spellPose(t, post);
      pose = blendPoses(base, spell, gather);
      const hand = pose.RightHand ?? ZERO;
      pose.RightHand = [
        hand[0] + 0.18 * recoil,
        hand[1] + 0.1 * recoil,
        hand[2] - 0.12 * recoil,
      ];
    }
    this.applyPose(pose);
    this.updateGazeFromPose(pose);

    // Whole-body motion: settle back, then levitate, spin up and shrink into the vortex.
    const lift = easeInOutCubic(clamp((post - 0.2) / 0.8, 0, 1));
    const spin = easeInCubic(clamp((post - 0.34) / 0.66, 0, 1));
    const collapse = easeInCubic(clamp((post - 0.84) / 0.16, 0, 1));
    const stepBack = 1 - easeOutCubic(clamp(t / 0.42, 0, 1));
    const bob = 0.035 * Math.sin(t * 5.4) * lift * (1 - collapse);
    this.motion.position.set(
      0.02 * Math.sin(t * 4.1) * lift * (1 - collapse),
      lift * CAST_LIFT + bob,
      -STARTLE_BACKSTEP * stepBack,
    );
    this.motion.rotation.set(
      0,
      spin * Math.PI * 2 * 1.65,
      0.045 * Math.cos(t * 8.2 + 0.6) * lift + 0.2 * collapse,
    );
    this.motion.scale.setScalar(Math.max(0.08, 1 - 0.92 * collapse));
    this.blobMaterial.opacity = 0.55 * (1 - 0.82 * lift) * (1 - collapse);
  }

  /** Spell half of the casting beat, after the snap has landed. */
  private spellPose(t: number, post: number): PoseMap {
    const gather = easeOutCubic(clamp(post / 0.3, 0, 1));
    const raise = easeInOutCubic(clamp((post - 0.05) / 0.32, 0, 1));
    const lift = easeInOutCubic(clamp((post - 0.2) / 0.8, 0, 1));
    const collapse = easeInCubic(clamp((post - 0.84) / 0.16, 0, 1));

    const wave = t * 10.5;
    const stir = Math.sin(wave);
    const stir2 = Math.cos(t * 8.2 + 0.6);
    const armZ = 1.18 * gather + 0.85 * raise + 0.1 * Math.sin(wave * 0.5) * gather;
    const armX = 0.18 * gather;

    return {
      LeftArm: [armX, -(0.18 * stir * gather), armZ + 0.14 * stir * gather],
      RightArm: [armX, 0.18 * stir * gather, -(armZ - 0.14 * stir * gather)],
      LeftForeArm: [
        gather * (-0.3 - 0.24 * raise + 0.15 * Math.sin(wave + 1.2)),
        0,
        0.12 * raise,
      ],
      RightForeArm: [
        gather * (-0.3 - 0.24 * raise + 0.15 * Math.sin(wave + 1.2 + Math.PI)),
        0,
        -0.12 * raise,
      ],
      LeftHand: [0.2 * stir * gather, 0.25 * stir2 * gather, 0.2 * stir2 * gather],
      RightHand: [-0.2 * stir * gather, -0.25 * stir2 * gather, 0.2 * stir2 * gather],
      Spine: [
        gather * (-0.1 * raise + 0.12 * collapse),
        0.06 * stir * gather,
        0.03 * stir2 * gather,
      ],
      Spine01: [gather * (-0.05 * raise + 0.05 * collapse), 0, 0],
      Spine02: [gather * (-0.035 * raise + 0.04 * collapse), 0, 0],
      neck: [0.02 * raise, 0, 0],
      Head: [
        gather * (-0.1 * raise + 0.16 * collapse),
        0.05 * stir2 * gather,
        0.04 * stir * gather,
      ],
      LeftUpLeg: [0.07 * lift, 0, 0.03 * lift],
      RightUpLeg: [0.09 * lift, 0, -0.03 * lift],
      LeftLeg: [-0.22 * lift, 0, 0],
      RightLeg: [-0.16 * lift, 0, 0],
      LeftFoot: [0.2 * lift, 0, 0],
      RightFoot: [0.16 * lift, 0, 0],
    };
  }

  /** Frees only the resources created by this controller; the cached GLTF stays reusable. */
  dispose(): void {
    this.face.dispose();
    this.palmSnow.dispose();
    this.props.dispose();
    this.model.removeFromParent();
    this.blobShadow.removeFromParent();
    this.exclamation.removeFromParent();
    for (const item of this.disposables) item.dispose();
    this.root.removeFromParent();
  }
}

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _vec = new THREE.Vector3();
