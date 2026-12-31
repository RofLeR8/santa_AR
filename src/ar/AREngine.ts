import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  CAMERA_HEIGHT,
  DEFAULT_PITCH_DEG,
  DEFAULT_YAW_DEG,
  SANTA_HEIGHT_DEFAULT,
  SANTA_HEIGHT_MAX,
  SANTA_HEIGHT_MIN,
  SANTA_HEIGHT_STEP,
  SNAP_LEAD_SECONDS,
  clamp,
  resolveTimings,
  type ARTimings,
  type ExperienceMode,
} from '../config';
import { sound } from '../audio/SoundEngine';
import {
  detectCapabilities,
  detectXRSupport,
  getCameraError,
  isFrontCamera,
  requestCameraStream,
  stopMediaStream,
  waitForVideoReady,
} from './camera';
import {
  computeCoverVerticalFov,
  computeDemoFov,
  computeScanPitch,
  getReticleHit,
  normalizeAngle,
} from './cameraMath';
import {
  deviceOrientationToQuaternion,
  getScreenAngle,
  normalizeOrientationSample,
  requestOrientationAccess,
} from './orientation';
import { loadSantaModel } from './santaModel';
import { VisualTranslationTracker } from './motionTracker';
import { SantaController } from './SantaController';
import { GiftBox } from './GiftBox';
import { Reticle } from './Reticle';
import { MagicSnow } from './MagicSnow';
import { CastVortex } from './CastVortex';
import { SnapBurst } from './SnapBurst';
import { isCameraInSantaFieldOfView } from './vision';
import type {
  ActiveARMode,
  CameraErrorCode,
  CameraErrorInfo,
  EngineEvents,
  EngineOptions,
  EnginePhase,
  ObservationActivity,
  TrackingSource,
} from './types';

const DEG2RAD = Math.PI / 180;
const DEFAULT_PITCH = DEFAULT_PITCH_DEG * DEG2RAD;
const DEFAULT_YAW = DEFAULT_YAW_DEG * DEG2RAD;
const PITCH_MIN = -72 * DEG2RAD;
const PITCH_MAX = 6 * DEG2RAD;
const SHAKE_DURATION = 1.05;
const DRAG_SENSITIVITY = 0.0042;

/** Texture for the far-away snow burst and the long-lived home swirl. */
const HOME_SWIRL = { count: 320, seed: 20261231, size: 1.0, sparkleRatio: 0.36, radius: 1.06 };
const EXIT_SWIRL = { count: 110, seed: 987654321, size: 0.9, sparkleRatio: 0.42, radius: 0.9 };
/** Snow vortex Santa conjures around himself while casting the vanishing spell. */
const CAST_SWIRL = { count: 300, seed: 20261231, size: 1.22, sparkleRatio: 0.34 };

/**
 * Santa's observation loop: three hands-on activities, each followed by a
 * room-scanning glance. Only during a glance (or the brief transition into it)
 * can the camera enter his field of view and get noticed.
 */
const OBSERVATION_CYCLE: readonly ObservationActivity[] = [
  'beard',
  'look',
  'gifts',
  'look',
  'snow',
  'look',
];

/** Short grace after observation starts while his head lowers to his hands. */
const OBSERVATION_GRACE_SECONDS = 0.6;

/**
 * Imperative AR engine. It owns the camera stream (or WebXR session), the
 * transparent Three.js layer and the full Santa choreography. React only sends
 * UI intents in and renders state coming back through EngineEvents.
 */
export class AREngine {
  // --- Infrastructure -----------------------------------------------------
  private readonly events: EngineEvents;
  private readonly requestedMode: ExperienceMode;
  private readonly timings: ARTimings;
  private readonly host: HTMLDivElement;
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;

  // --- Environment / lighting --------------------------------------------
  private readonly environmentTexture: THREE.Texture;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly warmLight: THREE.PointLight;
  private readonly shadowCatcher: THREE.Mesh;
  private readonly shadowCatcherGeometry: THREE.PlaneGeometry;
  private readonly shadowCatcherMaterial: THREE.ShadowMaterial;

  // --- Actors & effects ---------------------------------------------------
  private santa: SantaController | null = null;
  private gift: GiftBox | null = null;
  private readonly reticle: Reticle;
  private readonly magicHome: MagicSnow;
  private readonly magicExit: MagicSnow;
  private readonly castVortex: CastVortex;
  private readonly snapBurst: SnapBurst;
  private modelReady = false;

  // --- State --------------------------------------------------------------
  private disposed = false;
  private mode: ActiveARMode | null = null;
  private phase: EnginePhase = 'starting';
  private tracking: TrackingSource = 'touch';
  private hasHit = false;
  private moveMode = false;
  private currentHeight = SANTA_HEIGHT_DEFAULT;
  private floorY = 0;
  private readonly home = new THREE.Vector3(0, 0, -4.7);
  private readonly hitPoint = new THREE.Vector3();
  private readonly hitMatrix = new THREE.Matrix4();
  private readonly viewerPosition = new THREE.Vector3(0, CAMERA_HEIGHT, 0);
  private roundToken = 0;

  private lastSurfaceReported: boolean | null = null;
  private phaseElapsed = 0;
  private observationIndex = 0;
  private observationActivity: ObservationActivity = 'beard';
  private observationGrace = 0;
  private snapDue = false;
  private castTriggered = false;

  // --- Vision (camera inside Santa's field of view) ----------------------
  private readonly santaEye = new THREE.Vector3();
  private readonly santaGaze = new THREE.Vector3();
  private readonly viewCameraForward = new THREE.Vector3(0, 0, -1);
  private readonly xrCameraForward = new THREE.Vector3(0, 0, -1);

  // --- Camera / input fallback -------------------------------------------
  private cameraStream: MediaStream | null = null;
  private yaw = DEFAULT_YAW;
  private pitch = DEFAULT_PITCH;
  private pointerId: number | null = null;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerLastY = 0;
  private pointerMoved = false;

  // --- Device orientation -------------------------------------------------
  private orientationListenersAttached = false;
  private orientationActive = false;
  private orientationSnap = false;
  private readonly orientationTarget = new THREE.Quaternion();

  // --- Pseudo-6DoF camera translation (fallback camera mode) -------------
  private readonly translationTracker = new VisualTranslationTracker();
  private readonly trackingDelta = new THREE.Vector3();
  /** Assumed distance to the tracked scene (Santa's placement point), metres. */
  private trackingDepth = 2.8;

  // --- Camera shake -------------------------------------------------------
  private shakeTime = SHAKE_DURATION;
  private shakeAmplitude = 0;

  // --- WebXR --------------------------------------------------------------
  private xrSession: XRSession | null = null;
  private xrHitTestSource: XRHitTestSource | null = null;
  private xrRefSpace: XRReferenceSpace | null = null;
  private xrHitTransform: XRRigidTransform | null = null;
  private xrAnchor: XRAnchor | null = null;
  private xrAnchorsSupported = false;
  private xrSelectPending = false;
  private suppressXREnd = false;

  // --- Frame timing -------------------------------------------------------
  private lastFrameAt = 0;
  private elapsed = 0;

  constructor(options: EngineOptions) {
    this.events = options.events;
    this.requestedMode = options.mode;
    this.timings = resolveTimings();

    this.host = document.createElement('div');
    this.host.id = 'ar-engine-host';
    this.host.className = 'ar-engine-host';
    this.host.setAttribute('aria-hidden', 'true');
    document.body.appendChild(this.host);

    this.video = document.createElement('video');
    this.video.className = 'ar-video';
    this.video.muted = true;
    this.video.defaultMuted = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('webkit-playsinline', '');
    this.video.autoplay = true;
    this.host.appendChild(this.video);

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ar-canvas';
    this.canvas.style.touchAction = 'none';
    this.host.appendChild(this.canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera(52, 1, 0.05, 80);
    this.camera.position.set(0, CAMERA_HEIGHT, 0);
    this.scene.background = null;

    // Image-based lighting gives the velvet, fur and gold a realistic sheen.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environmentTexture = pmrem.fromScene(room, 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.environmentTexture;
    this.scene.environmentIntensity = 0.48;

    this.scene.add(new THREE.HemisphereLight(0xd5e4ff, 0x3a2a22, 0.9));

    this.keyLight = new THREE.DirectionalLight(0xffd8ae, 2.7);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 14;
    this.keyLight.shadow.camera.left = -3.4;
    this.keyLight.shadow.camera.right = 3.4;
    this.keyLight.shadow.camera.top = 3.4;
    this.keyLight.shadow.camera.bottom = -3.4;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0x83b4ff, 2.15);
    this.scene.add(this.rimLight, this.rimLight.target);

    this.fillLight = new THREE.DirectionalLight(0x9fb7e6, 0.55);
    this.scene.add(this.fillLight, this.fillLight.target);

    this.warmLight = new THREE.PointLight(0xff9e5c, 2.0, 6, 2);
    this.scene.add(this.warmLight);

    this.shadowCatcherGeometry = new THREE.PlaneGeometry(20, 20);
    this.shadowCatcherGeometry.rotateX(-Math.PI / 2);
    this.shadowCatcherMaterial = new THREE.ShadowMaterial({
      color: 0x05070c,
      opacity: 0.34,
      transparent: true,
      depthWrite: false,
    });
    this.shadowCatcher = new THREE.Mesh(this.shadowCatcherGeometry, this.shadowCatcherMaterial);
    this.shadowCatcher.position.y = 0.002;
    this.shadowCatcher.receiveShadow = true;
    this.shadowCatcher.renderOrder = 1;
    this.scene.add(this.shadowCatcher);

    this.reticle = new Reticle();
    this.scene.add(this.reticle.group);

    this.magicHome = new MagicSnow(HOME_SWIRL);
    this.magicExit = new MagicSnow(EXIT_SWIRL);
    this.scene.add(this.magicHome.group, this.magicExit.group);

    this.castVortex = new CastVortex(CAST_SWIRL);
    this.scene.add(this.castVortex.group);

    this.snapBurst = new SnapBurst();
    this.scene.add(this.snapBurst.group);

    this.positionLightsDefault();

    // Input
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.resize();

    // One persistent render loop works for both WebGL and WebXR sessions.
    this.renderer.setAnimationLoop(this.frame);
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__santaEngine = this;
    }
    void this.start();
  }

  // ======================================================================
  // Public API (called by React UI on user intent)
  // ======================================================================

  /** Dismisses the onboarding overlay and shows the floor reticle. */
  async beginScanning(): Promise<void> {
    if (this.disposed || this.phase !== 'intro') return;

    if (this.mode === 'camera' && !this.orientationListenersAttached) {
      let granted = false;
      try {
        const permission = await requestOrientationAccess();
        granted = permission.granted;
      } catch {
        granted = false;
      }
      if (this.disposed || this.phase !== 'intro') return;
      if (granted) this.attachOrientationListeners();
    }

    this.moveMode = false;
    this.lastSurfaceReported = null;
    this.phase = 'scanning';
    this.events.onSurface(false);
    this.lastSurfaceReported = false;
    this.events.onPhase('scanning');
  }

  /** Enables / disables tap-to-reposition while tuning the placement. */
  setMoveMode(enabled: boolean): void {
    if (this.phase !== 'tuning' || this.disposed) return;
    this.moveMode = enabled;
    this.lastSurfaceReported = null;
    if (enabled && this.mode === 'camera' && !this.orientationActive) {
      // Tuning may have tilted the virtual camera up to frame Santa's hat.
      // Tilt back toward the floor so the reticle is visible for repositioning.
      this.pitch = computeScanPitch(this.camera.fov);
    }
  }

  /** Sets the physical height (clamped to 1.70–1.90 m, 5 cm steps). */
  setHeight(height: number): number {
    const stepped = Math.round(height / SANTA_HEIGHT_STEP) * SANTA_HEIGHT_STEP;
    const clamped = clamp(stepped, SANTA_HEIGHT_MIN, SANTA_HEIGHT_MAX);
    this.currentHeight = clamped;
    if (this.santa) {
      this.santa.setHeight(clamped);
      this.gift?.setHeight(clamped);
    }
    return clamped;
  }

  getHeight(): number {
    return this.currentHeight;
  }

  /** Rotates Santa around the vertical axis (radians) while tuning. */
  rotateBy(deltaRadians: number): number {
    if (this.phase !== 'tuning' || !this.santa || this.disposed) return 0;
    const next = normalizeAngle(this.santa.getBaseYaw() + deltaRadians);
    this.santa.setYaw(next, true);
    return next;
  }

  /** Starts the observation phase after the user has placed Santa. */
  startObservation(): void {
    if (this.phase !== 'tuning' || !this.santa || this.disposed) return;
    this.moveMode = false;
    this.phase = 'observing';
    this.phaseElapsed = 0;
    this.observationIndex = 0;
    this.observationActivity = OBSERVATION_CYCLE[0];
    this.observationGrace = OBSERVATION_GRACE_SECONDS;
    this.snapDue = false;
    this.castTriggered = false;
    this.snapBurst.reset();
    // Santa only switches activities when he sees the camera; there is no
    // timer that could make him vanish on his own.
    this.santa.startObserving(this.observationActivity, this.activitySeconds(this.observationActivity));
    this.events.onObservation({ activity: this.observationActivity });
    this.events.onPhase('observing');
    sound.cue('start');
  }

  /** Duration of one observation activity, in seconds. */
  private activitySeconds(activity: ObservationActivity): number {
    switch (activity) {
      case 'beard':
        return this.timings.beardMs / 1000;
      case 'gifts':
        return this.timings.giftsMs / 1000;
      case 'snow':
        return this.timings.snowMs / 1000;
      case 'look':
      default:
        return this.timings.lookMs / 1000;
    }
  }

  /** Current observation activity (exposed for debugging / tests). */
  getObservation(): ObservationActivity | null {
    return this.phase === 'observing' ? this.observationActivity : null;
  }

  /** Seconds elapsed in the current observation activity. */
  getObservationElapsed(): number {
    return this.phase === 'observing' ? this.phaseElapsed : 0;
  }

  /** Resets Santa, the gift and all effects, returning to floor scanning. */
  restartRound(): void {
    if (this.disposed) return;
    if (this.phase === 'starting') return;
    this.cancelAnchor();
    this.roundToken++;
    this.moveMode = false;
    this.phase = 'scanning';
    this.phaseElapsed = 0;
    this.observationIndex = 0;
    this.observationGrace = 0;
    this.snapDue = false;
    this.castTriggered = false;
    this.lastSurfaceReported = null;
    this.shakeTime = SHAKE_DURATION;
    this.castVortex.reset();
    this.snapBurst.reset();
    this.magicHome.reset();
    this.magicExit.reset();
    this.gift?.reset();
    this.gift?.setHeight(this.currentHeight);
    this.santa?.hide();
    this.reticle.visibleNow = false;
    if (this.mode !== 'xr') {
      // A fresh round starts from the default view/position so the floor
      // reticle is guaranteed to be reachable even if the camera was dragged
      // or the viewer moved around earlier.
      this.camera.position.set(0, CAMERA_HEIGHT, 0);
      this.viewerPosition.copy(this.camera.position);
      this.translationTracker.reset();
      this.trackingDepth = 2.8;
      if (!this.orientationActive) {
        this.yaw = DEFAULT_YAW;
        this.pitch = this.mode === 'camera' ? computeScanPitch(this.camera.fov) : DEFAULT_PITCH;
      }
    }
    this.events.onPhase('scanning');
  }

  /** Stops the camera / XR session and releases every GPU resource. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);

    this.detachOrientationListeners();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    window.visualViewport?.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    if (this.cameraStream) {
      stopMediaStream(this.cameraStream);
      this.cameraStream = null;
    }
    this.video.pause();
    this.video.srcObject = null;

    void this.teardownXR(true);

    this.santa?.dispose();
    this.santa = null;
    this.gift?.dispose();
    this.gift = null;
    this.reticle.dispose();
    this.magicHome.dispose();
    this.magicExit.dispose();
    this.castVortex.dispose();
    this.snapBurst.dispose();
    this.shadowCatcherGeometry.dispose();
    this.shadowCatcherMaterial.dispose();
    this.environmentTexture.dispose();

    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.host.remove();
    document.documentElement.classList.remove('ar-xr-active');
  }

  // ======================================================================
  // Startup: mode selection, WebXR and camera
  // ======================================================================

  private async start(): Promise<void> {
    try {
      this.events.onStatus('checking');
      const caps = detectCapabilities();
      if (!caps.webgl) {
        this.fail({ code: 'webgl' });
        return;
      }

      if (this.requestedMode === 'demo') {
        await this.startDemo();
        return;
      }

      if (!caps.secureContext) {
        this.fail({ code: 'insecure' });
        return;
      }
      if (!caps.hasGetUserMedia) {
        this.fail({ code: 'unsupported' });
        return;
      }

      if (this.requestedMode === 'auto') {
        const xrSupported = await detectXRSupport();
        if (this.disposed) return;
        if (xrSupported) {
          const result = await this.tryStartXR();
          if (this.disposed || result === 'started' || result === 'fatal') return;
          // WebXR refused for a non-permission reason → seamless camera fallback.
        }
      }

      await this.startCamera();
    } catch (error) {
      if (!this.disposed) {
        this.fail({ code: 'unknown', detail: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  private async tryStartXR(): Promise<'started' | 'fallback' | 'fatal'> {
    let session: XRSession | null = null;
    const overlayRoot = document.getElementById('root');

    try {
      this.events.onStatus('xr');
      const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
      if (!xr || !overlayRoot) return 'fallback';

      session = await xr.requestSession('immersive-ar', {
        requiredFeatures: ['hit-test', 'dom-overlay'],
        optionalFeatures: ['anchors', 'light-estimation'],
        domOverlay: { root: overlayRoot },
      });
      if (this.disposed) {
        this.suppressXREnd = true;
        await session.end().catch(() => undefined);
        return 'fallback';
      }

      this.xrSession = session;
      session.addEventListener('select', this.onXRSelect);
      session.addEventListener('end', this.onXRSessionEnded);

      this.renderer.xr.enabled = true;
      this.renderer.xr.setReferenceSpaceType('local');
      await this.renderer.xr.setSession(session);

      const viewerSpace = await session.requestReferenceSpace('viewer');
      const refSpace = (await session.requestReferenceSpace('local')) as XRReferenceSpace;
      const hitTestSource = await session.requestHitTestSource?.({ space: viewerSpace });
      if (!hitTestSource) {
        throw Object.assign(new Error('Hit-test source unavailable'), {
          name: 'NotSupportedError',
        });
      }

      this.xrRefSpace = refSpace;
      this.xrHitTestSource = hitTestSource;
      const features = (session as XRSession & { enabledFeatures?: string[] }).enabledFeatures;
      this.xrAnchorsSupported = !!features?.includes('anchors');

      document.documentElement.classList.add('ar-xr-active');

      this.events.onStatus('model');
      try {
        await this.ensureModelAndScene();
      } catch (error) {
        await this.teardownXR(true);
        this.fail({
          code: 'model-load',
          detail: error instanceof Error ? error.message : String(error),
        });
        return 'fatal';
      }
      if (this.disposed) return 'fallback';

      this.mode = 'xr';
      this.tracking = 'xr';
      this.host.dataset.mode = 'xr';
      this.enterIntro();
      return 'started';
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (session) {
        await this.teardownXR(true);
      } else {
        this.renderer.xr.enabled = false;
        document.documentElement.classList.remove('ar-xr-active');
      }
      if (this.disposed) return 'fallback';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.fail({
          code: 'permission-denied',
          detail: `${name}: ${error instanceof Error ? error.message : ''}`,
        });
        return 'fatal';
      }
      return 'fallback';
    }
  }

  private async startCamera(): Promise<void> {
    this.events.onStatus('camera');
    let stream: MediaStream;
    try {
      stream = await requestCameraStream();
    } catch (error) {
      if (!this.disposed) this.fail(getCameraError(error));
      return;
    }

    if (this.disposed) {
      stopMediaStream(stream);
      return;
    }

    this.cameraStream = stream;
    this.host.classList.toggle('is-front', isFrontCamera(stream));
    this.video.srcObject = stream;

    try {
      await this.video.play();
      await waitForVideoReady(this.video);
    } catch (error) {
      stopMediaStream(stream);
      this.cameraStream = null;
      this.video.srcObject = null;
      if (!this.disposed) {
        this.fail(getCameraError(error, 'busy'));
      }
      return;
    }
    if (this.disposed) return;

    this.events.onStatus('model');
    try {
      await this.ensureModelAndScene();
    } catch (error) {
      if (!this.disposed) {
        this.fail({
          code: 'model-load',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    if (this.disposed) return;

    this.mode = 'camera';
    this.tracking = 'touch';
    this.host.dataset.mode = 'camera';
    this.setupFallbackCamera();
    this.enterIntro();
  }

  private async startDemo(): Promise<void> {
    this.mode = 'demo';
    this.host.dataset.mode = 'demo';
    this.events.onStatus('model');
    try {
      await this.ensureModelAndScene();
    } catch (error) {
      if (!this.disposed) {
        this.fail({
          code: 'model-load',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    if (this.disposed) return;

    this.tracking = 'touch';
    this.setupFallbackCamera();
    this.enterIntro();
  }

  private async ensureModelAndScene(): Promise<void> {
    if (this.modelReady) return;
    const gltf = await loadSantaModel();
    if (this.disposed) return;

    // Make sure the tag's display font is ready before drawing its canvas texture.
    try {
      await Promise.race([
        document.fonts?.ready ?? Promise.resolve(),
        new Promise((resolve) => window.setTimeout(resolve, 900)),
      ]);
    } catch {
      // Font loading is best-effort only.
    }
    if (this.disposed) return;

    this.santa = new SantaController(gltf);
    this.santa.setHeight(this.currentHeight);
    this.scene.add(this.santa.root);

    this.gift = new GiftBox();
    this.scene.add(this.gift.group);

    this.modelReady = true;
  }

  private setupFallbackCamera(): void {
    this.yaw = DEFAULT_YAW;
    this.pitch = DEFAULT_PITCH;
    this.orientationActive = false;
    this.orientationSnap = false;
    this.shakeTime = SHAKE_DURATION;
    this.camera.position.set(0, CAMERA_HEIGHT, 0);
    this.viewerPosition.copy(this.camera.position);
    this.translationTracker.reset();
    this.trackingDepth = 2.8;
    this.resize();
    if (this.mode === 'camera') {
      // Narrower real-camera FOV needs a slightly shallower default pitch so
      // that a full-height Santa fits above the floor reticle.
      this.pitch = computeScanPitch(this.camera.fov);
    }
  }

  private enterIntro(): void {
    this.phase = 'intro';
    this.moveMode = false;
    this.phaseElapsed = 0;
    this.hasHit = false;
    this.lastSurfaceReported = null;
    this.reticle.visibleNow = false;
    this.santa?.hide();
    this.gift?.reset();
    this.magicHome.reset();
    this.magicExit.reset();
    this.castVortex.reset();
    this.snapBurst.reset();
    this.snapDue = false;
    this.castTriggered = false;
    this.events.onReady({ mode: this.mode ?? 'camera', tracking: this.tracking });
    this.events.onTrackingSource(this.tracking);
    this.events.onPhase('intro');
  }

  private fail(error: CameraErrorInfo): void {
    if (this.disposed) return;
    this.stopCameraStream();
    sound.cue('error');
    this.events.onError(error);
  }

  private stopCameraStream(): void {
    if (this.cameraStream) {
      stopMediaStream(this.cameraStream);
      this.cameraStream = null;
    }
    this.video.pause();
    this.video.srcObject = null;
  }

  // ======================================================================
  // WebXR lifecycle
  // ======================================================================

  private readonly onXRSelect = (): void => {
    if (this.disposed) return;
    if (this.phase === 'scanning' || (this.phase === 'tuning' && this.moveMode)) {
      this.xrSelectPending = true;
    }
  };

  private readonly onXRSessionEnded = (): void => {
    if (this.disposed || this.suppressXREnd) return;
    void this.handleXRSessionLost();
  };

  private async handleXRSessionLost(): Promise<void> {
    if (!this.xrSession) return;
    await this.teardownXR(false);
    if (this.disposed) return;

    this.roundToken++;
    this.santa?.hide();
    this.gift?.reset();
    this.magicHome.reset();
    this.magicExit.reset();
    this.castVortex.reset();
    this.snapBurst.reset();
    this.snapDue = false;
    this.castTriggered = false;
    this.reticle.visibleNow = false;
    this.mode = null;
    this.phase = 'starting';
    this.events.onPhase('starting');
    await this.startCamera();
  }

  private async teardownXR(explicitEnd: boolean): Promise<void> {
    const session = this.xrSession;
    this.xrSession = null;
    this.xrSelectPending = false;
    this.xrHitTransform = null;

    try {
      this.xrHitTestSource?.cancel();
    } catch {
      // already cancelled
    }
    this.xrHitTestSource = null;
    this.xrRefSpace = null;

    if (this.xrAnchor) {
      try {
        this.xrAnchor.delete();
      } catch {
        // anchor already gone
      }
      this.xrAnchor = null;
    }

    if (session) {
      session.removeEventListener('select', this.onXRSelect);
      session.removeEventListener('end', this.onXRSessionEnded);
      if (explicitEnd) {
        this.suppressXREnd = true;
        try {
          await session.end();
        } catch {
          // session may already have ended
        }
        this.suppressXREnd = false;
      }
    }

    this.renderer.xr.enabled = false;
    document.documentElement.classList.remove('ar-xr-active');
  }

  private cancelAnchor(): void {
    if (this.xrAnchor) {
      try {
        this.xrAnchor.delete();
      } catch {
        // ignore
      }
      this.xrAnchor = null;
    }
  }

  private createAnchorFromHit(frame: XRFrame, transform: XRRigidTransform): void {
    if (!this.xrAnchorsSupported || !this.xrRefSpace || typeof frame.createAnchor !== 'function') {
      return;
    }
    const round = this.roundToken;
    frame
      .createAnchor(transform, this.xrRefSpace)
      .then((anchor) => {
        if (
          this.disposed ||
          this.roundToken !== round ||
          this.phase === 'scanning' ||
          this.phase === 'casting' ||
          this.phase === 'finale'
        ) {
          try {
            anchor.delete();
          } catch {
            // ignore
          }
          return;
        }
        this.cancelAnchor();
        this.xrAnchor = anchor;
      })
      .catch(() => undefined);
  }

  // ======================================================================
  // Device orientation (fallback camera mode)
  // ======================================================================

  private attachOrientationListeners(): void {
    if (this.orientationListenersAttached) return;
    this.orientationListenersAttached = true;
    window.addEventListener('deviceorientation', this.onDeviceOrientation, true);
  }

  private detachOrientationListeners(): void {
    if (!this.orientationListenersAttached) return;
    this.orientationListenersAttached = false;
    window.removeEventListener('deviceorientation', this.onDeviceOrientation, true);
  }

  private readonly onDeviceOrientation = (event: DeviceOrientationEvent): void => {
    if (this.disposed || this.mode !== 'camera') return;
    const sample = normalizeOrientationSample(event.alpha, event.beta, event.gamma);
    if (!sample) return;
    deviceOrientationToQuaternion(
      sample.alpha,
      sample.beta,
      sample.gamma,
      getScreenAngle(),
      this.orientationTarget,
    );
    if (!this.orientationActive) {
      this.orientationActive = true;
      this.orientationSnap = true;
      this.tracking = 'orientation';
      // Orientation may activate after the intro: start translation tracking
      // from the origin with the default scene depth.
      this.camera.position.set(0, CAMERA_HEIGHT, 0);
      this.viewerPosition.copy(this.camera.position);
      this.translationTracker.reset();
      this.trackingDepth = 2.8;
      this.events.onTrackingSource('orientation');
    }
  };

  // ======================================================================
  // Rendering, camera and hit detection
  // ======================================================================

  private readonly frame = (_time?: number, incomingXRFrame?: XRFrame): void => {
    if (this.disposed) return;

    const now = performance.now();
    let dt = this.lastFrameAt > 0 ? (now - this.lastFrameAt) / 1000 : 0.016;
    this.lastFrameAt = now;
    dt = clamp(dt, 0.001, 0.1);
    this.elapsed += dt;

    const xrFrame = this.renderer.xr.isPresenting ? incomingXRFrame : undefined;

    if (this.mode !== 'xr') {
      this.updateFallbackCamera(dt);
    }

    this.updateHitState(xrFrame);

    if (this.mode === 'xr' && xrFrame && this.xrSelectPending) {
      this.xrSelectPending = false;
      if (this.hasHit && this.xrHitTransform) {
        const canPlace =
          this.phase === 'scanning' || (this.phase === 'tuning' && this.moveMode);
        if (canPlace) {
          const isMove = this.phase === 'tuning';
          const transform = this.xrHitTransform;
          this.placeSantaAtHit(isMove);
          if (!isMove) this.createAnchorFromHit(xrFrame, transform);
        }
      }
    }

    if (
      this.mode === 'xr' &&
      xrFrame &&
      this.xrAnchor &&
      this.xrRefSpace &&
      this.santa &&
      (this.phase === 'tuning' || this.phase === 'observing' || this.phase === 'noticed')
    ) {
      try {
        const anchorPose = xrFrame.getPose(this.xrAnchor.anchorSpace, this.xrRefSpace);
        if (anchorPose) {
          this.santa.root.position.x = anchorPose.transform.position.x;
          this.santa.root.position.z = anchorPose.transform.position.z;
          this.home.x = anchorPose.transform.position.x;
          this.home.z = anchorPose.transform.position.z;
        }
      } catch {
        // Anchors are an enhancement; hit-test placement remains stable without them.
      }
    }

    this.updatePhase(dt);

    this.syncReticle(dt);

    this.santa?.update(dt);
    this.gift?.update(dt, this.elapsed);

    // The game rule: Santa only notices the camera when it actually enters
    // his field of view while he is observing. Hands-on activities keep his
    // head down, so only his "look" beats (room scan) can see the camera;
    // during the short blend into them his gaze is ignored, which keeps the
    // rule fair and readable. Checked after the pose update so the gaze
    // direction and eye position match the rendered frame.
    if (this.phase === 'observing') {
      this.observationGrace = Math.max(0, this.observationGrace - dt);
      if (
        this.observationActivity === 'look' &&
        this.observationGrace <= 0 &&
        this.isCameraInSantaView()
      ) {
        this.triggerNoticed();
      }
    }

    // Fire the finger snap on the exact frame it is due, after the pose is set.
    if (this.phase === 'casting' && this.snapDue) {
      this.snapDue = false;
      this.fireSnap();
    }

    const pointScale = this.mode === 'xr' ? 1.9 : (this.canvas.height || 900) / 900;
    this.magicHome.update(dt, pointScale);
    this.magicExit.update(dt, pointScale);
    this.castVortex.update(dt, pointScale);
    this.snapBurst.update(dt);

    this.renderer.render(this.scene, this.camera);
  };

  private updateFallbackCamera(dt: number): void {
    if (this.phase === 'starting') return;

    let shakePitch = 0;
    let shakeYaw = 0;
    let shakeRoll = 0;
    if (this.shakeTime < SHAKE_DURATION) {
      const left = 1 - this.shakeTime / SHAKE_DURATION;
      const amp = this.shakeAmplitude * left * left;
      shakePitch = Math.sin(this.shakeTime * 52) * amp;
      shakeYaw = Math.cos(this.shakeTime * 41) * amp * 0.75;
      shakeRoll = Math.sin(this.shakeTime * 33.7 + 1.2) * amp * 0.6;
      this.shakeTime += dt;
    }

    if (this.orientationActive && this.mode === 'camera') {
      if (this.orientationSnap) {
        this.camera.quaternion.copy(this.orientationTarget);
        this.orientationSnap = false;
      } else {
        _quat.copy(this.camera.quaternion).slerp(this.orientationTarget, 1 - Math.exp(-16 * dt));
        this.camera.quaternion.copy(_quat);
      }
      // Estimate physical phone translation from the camera feed so the
      // virtual camera moves with the viewer and Santa stays anchored to his
      // real-world floor point instead of sliding with the camera.
      this.updateTranslationTracking(dt);
      if (shakePitch !== 0 || shakeYaw !== 0 || shakeRoll !== 0) {
        _euler.set(shakePitch, shakeYaw, shakeRoll, 'YXZ');
        _quat.setFromEuler(_euler);
        this.camera.quaternion.multiply(_quat);
      }
    } else {
      _euler.set(this.pitch + shakePitch, this.yaw + shakeYaw, shakeRoll, 'YXZ');
      this.camera.quaternion.setFromEuler(_euler);
    }

    this.camera.updateMatrixWorld(true);
    this.viewerPosition.copy(this.camera.position);
  }

  /**
   * Pseudo-6DoF for the orientation-driven fallback: feeds the live camera
   * frames to the visual tracker and shifts the virtual camera in world space
   * by the estimated lateral/vertical phone movement. The camera stays inside
   * a small comfort box so tracking noise can never lose the scene.
   */
  private updateTranslationTracking(dt: number): void {
    const width = this.host.clientWidth || window.innerWidth;
    const height = this.host.clientHeight || window.innerHeight;
    const allow =
      this.phase !== 'starting' &&
      this.phase !== 'intro' &&
      !this.host.classList.contains('is-front');
    const moved = this.translationTracker.update(
      {
        video: this.video,
        viewWidth: width,
        viewHeight: height,
        fovDeg: this.camera.fov,
        cameraQuaternion: this.camera.quaternion,
        depth: this.trackingDepth,
        dt,
        allow,
      },
      this.trackingDelta,
    );
    if (!moved) return;
    const position = this.camera.position;
    position.x = clamp(position.x + this.trackingDelta.x, -2.8, 2.8);
    position.y = clamp(position.y + this.trackingDelta.y, 0.7, 2.2);
    position.z = clamp(position.z + this.trackingDelta.z, -2.8, 2.8);
  }

  private updateHitState(xrFrame?: XRFrame): void {
    if (this.mode === 'xr') {
      if (!xrFrame || !this.xrHitTestSource || !this.xrRefSpace) {
        this.hasHit = false;
        return;
      }
      try {
        const viewerPose = xrFrame.getViewerPose(this.xrRefSpace);
        if (viewerPose) {
          const p = viewerPose.transform.position;
          this.viewerPosition.set(p.x, p.y, p.z);
          _quat.set(
            viewerPose.transform.orientation.x,
            viewerPose.transform.orientation.y,
            viewerPose.transform.orientation.z,
            viewerPose.transform.orientation.w,
          );
          this.xrCameraForward.set(0, 0, -1).applyQuaternion(_quat).normalize();
        }
        const results = xrFrame.getHitTestResults(this.xrHitTestSource);
        if (results.length > 0) {
          const pose = results[0].getPose(this.xrRefSpace);
          if (pose) {
            this.hitMatrix.fromArray(pose.transform.matrix);
            this.hitPoint.setFromMatrixPosition(this.hitMatrix);
            this.xrHitTransform = pose.transform;
            this.hasHit = true;
            return;
          }
        }
      } catch {
        // fall through to "no hit" state
      }
      this.hasHit = false;
      this.xrHitTransform = null;
      return;
    }

    if (this.mode === 'camera' || this.mode === 'demo') {
      const hit = getReticleHit(this.camera, this.hitPoint);
      this.hasHit = !!hit;
      if (hit) this.hitMatrix.identity();
      return;
    }

    this.hasHit = false;
  }

  private syncReticle(dt: number): void {
    const active = this.phase === 'scanning' || (this.phase === 'tuning' && this.moveMode);
    if (!active) {
      this.reticle.visibleNow = false;
      this.lastSurfaceReported = null;
      return;
    }

    this.reticle.visibleNow = this.hasHit;
    if (this.hasHit) {
      if (this.mode === 'xr') this.reticle.setPoseFromMatrix(this.hitMatrix);
      else this.reticle.setPosition(this.hitPoint.x, this.hitPoint.z, this.hitPoint.y + 0.008);
    }

    if (this.lastSurfaceReported !== this.hasHit) {
      this.lastSurfaceReported = this.hasHit;
      this.events.onSurface(this.hasHit);
    }
    this.reticle.update(dt, this.elapsed);
  }

  // ======================================================================
  // Phase choreography
  // ======================================================================

  private updatePhase(dt: number): void {
    switch (this.phase) {
      case 'observing': {
        this.phaseElapsed += dt;
        const duration = this.activitySeconds(this.observationActivity);
        if (this.phaseElapsed >= duration) {
          // Advance to the next activity in the loop (the "look" beats are the
          // only moments the camera can be noticed).
          this.phaseElapsed -= duration;
          this.observationIndex = (this.observationIndex + 1) % OBSERVATION_CYCLE.length;
          this.observationActivity = OBSERVATION_CYCLE[this.observationIndex];
          const nextDuration = this.activitySeconds(this.observationActivity);
          this.santa?.setObservationActivity(this.observationActivity, nextDuration);
          this.events.onObservation({ activity: this.observationActivity });
        }
        break;
      }
      case 'noticed': {
        this.phaseElapsed += dt;
        if (this.phaseElapsed >= this.timings.startledMs / 1000) this.beginCasting();
        break;
      }
      case 'casting': {
        // Santa's procedural casting pose and the snow vortex run on their own
        // clocks; the vortex itself is triggered at the finger snap. The phase
        // only waits for the spell to finish before he vanishes into it.
        const duration = this.timings.castMs / 1000;
        const lead = Math.min(SNAP_LEAD_SECONDS, duration * 0.5);
        this.phaseElapsed += dt;
        if (!this.castTriggered && this.phaseElapsed >= lead) {
          this.castTriggered = true;
          this.snapDue = true;
        }
        if (this.phaseElapsed >= duration) this.finishCasting();
        break;
      }
      default:
        break;
    }
  }

  private isCameraInSantaView(): boolean {
    if (!this.santa || this.disposed) return false;
    this.santa.getEyePosition(this.santaEye);
    this.santa.getGazeDirection(this.santaGaze);

    if (this.mode === 'xr') {
      const length = this.xrCameraForward.lengthSq();
      if (length < 1e-6) return false;
      this.viewCameraForward.copy(this.xrCameraForward);
    } else {
      this.camera.getWorldDirection(this.viewCameraForward);
    }

    // Santa looks at the camera lens; the camera lens has to point back at his face.
    _vecB.copy(this.santaEye);
    _vecB.y -= 0.03 * this.santa.root.scale.y;
    return isCameraInSantaFieldOfView({
      santaEye: this.santaEye,
      santaForward: this.santaGaze,
      santaTarget: _vecB,
      cameraPosition: this.viewerPosition,
      cameraForward: this.viewCameraForward,
    });
  }

  private triggerNoticed(): void {
    if (this.phase !== 'observing') return;
    this.phase = 'noticed';
    this.phaseElapsed = 0;
    this.observationGrace = 0;
    this.santa?.startStartled(this.timings.startledMs / 1000);
    this.shakeAmplitude = 0.017;
    this.shakeTime = 0;
    this.events.onPhase('noticed');
    sound.cue('noticed');
  }

  /**
   * Start of the casting beat: Santa raises his hand to snap his fingers. The
   * snow vortex is NOT conjured yet — it bursts to life at the snap (`fireSnap`).
   */
  private beginCasting(): void {
    if (this.phase !== 'noticed' || !this.santa) return;
    const duration = this.timings.castMs / 1000;
    this.phase = 'casting';
    this.phaseElapsed = 0;
    this.snapDue = false;
    this.castTriggered = false;
    this.castVortex.reset();
    this.snapBurst.reset();
    this.santa.startCasting(duration);
    this.events.onPhase('casting');
  }

  /** The deliberate finger snap: sparkle burst, snap sound, then the vortex rises. */
  private fireSnap(): void {
    if (!this.santa) return;
    const duration = this.timings.castMs / 1000;
    const lead = Math.min(SNAP_LEAD_SECONDS, duration * 0.5);

    // Flash + ring exactly at the snapping fingers.
    this.santa.getSnapPoint(_vecA);
    this.snapBurst.trigger(_vecA, 0.78 * this.santa.root.scale.x);

    // A magical rumble as the storm starts to gather right after the snap.
    this.shakeAmplitude = 0.01;
    this.shakeTime = 0;

    this.castVortex.reset();
    _vecA.set(this.home.x, this.floorY, this.home.z);
    this.castVortex.trigger(_vecA, {
      build: Math.max(0.25, duration - lead - 0.08),
      hold: 0.24,
      fadeOut: 1.25,
      intensity: 1,
      height: this.currentHeight,
    });
    sound.cue('snap');
    sound.cue('cast', duration - lead);
  }

  private finishCasting(): void {
    if (!this.santa) return;
    _vecA.set(this.home.x, this.floorY, this.home.z);

    // Flash + burst at the spot where he was standing, then hide him.
    this.castVortex.burst(1);
    this.santa.vanish();

    // The vortex dissolves into the lingering home swirl (with the gift) and a
    // parting burst; the smaller exit swirl adds sparkle around the gift.
    this.magicHome.trigger(this.home, { hold: 45, fadeOut: 3.4, intensity: 1 });
    this.magicExit.trigger(_vecA, { hold: 0.35, fadeOut: 1.9, intensity: 0.92 });
    this.gift?.glowUp();

    this.phase = 'finale';
    this.phaseElapsed = 0;
    this.events.onPhase('finale');
    sound.cue('finale');
  }

  /** Places (or repositions) Santa and the gift at the current reticle hit. */
  private placeSantaAtHit(isMove: boolean): void {
    if (!this.santa || !this.gift) return;

    this.cancelAnchor();
    this.roundToken++;
    this.home.copy(this.hitPoint);
    this.floorY = this.home.y;

    // Assumed scene depth for visual translation tracking: the distance from
    // the viewer to Santa's torso around the newly placed point.
    const depthDx = this.home.x - this.viewerPosition.x;
    const depthDz = this.home.z - this.viewerPosition.z;
    const depthDy =
      this.home.y + Math.min(1.1, this.currentHeight * 0.55) - this.viewerPosition.y;
    this.trackingDepth = clamp(
      Math.hypot(depthDx, depthDy, depthDz),
      1.2,
      8,
    );
    this.translationTracker.reset();

    _vecA.set(this.home.x - this.viewerPosition.x, 0, this.home.z - this.viewerPosition.z);
    if (_vecA.lengthSq() < 0.0025) _vecA.set(0, 0, -1);
    _vecA.normalize();
    const fx = _vecA.x;
    const fz = _vecA.z;
    const rightX = -fz;
    const rightZ = fx;

    const facingYaw = Math.atan2(-fx, -fz);

    this.santa.setHeight(this.currentHeight);
    this.santa.place(this.home.x, this.home.z, facingYaw, !isMove, this.floorY);
    this.framePlacedSanta();

    const giftX = this.home.x + rightX * 0.56 - fx * 0.16;
    const giftZ = this.home.z + rightZ * 0.56 - fz * 0.16;
    const giftYaw = Math.atan2(this.viewerPosition.x - giftX, this.viewerPosition.z - giftZ) - 0.16;
    this.gift.show(giftX, giftZ, giftYaw, this.currentHeight, this.floorY);

    this.positionLightsAtHome(fx, fz, rightX, rightZ);
    this.shadowCatcher.position.set(this.home.x, this.floorY + 0.002, this.home.z);

    this.magicHome.reset();
    this.magicExit.reset();
    this.castVortex.reset();
    this.snapBurst.reset();
    this.shakeTime = SHAKE_DURATION;
    this.phaseElapsed = 0;
    this.observationIndex = 0;
    this.observationGrace = 0;
    this.snapDue = false;
    this.castTriggered = false;
    this.moveMode = false;
    this.lastSurfaceReported = null;
    this.phase = 'tuning';

    sound.cue(isMove ? 'click' : 'place');
    this.events.onPhase('tuning');
  }

  /**
   * Camera fallback only: after Santa is placed, keeps his feet at the centre
   * of the screen when the whole figure fits; if the chosen spot is close (or
   * the viewport is short), tilts the virtual view up just enough to leave a
   * 7% headroom above his hat. The placement itself is not moved.
   */
  private framePlacedSanta(): void {
    if (this.mode !== 'camera' || this.orientationActive || !this.santa) return;
    const distance = Math.hypot(
      this.home.x - this.camera.position.x,
      this.home.z - this.camera.position.z,
    );
    if (distance < 0.25) return;

    const eyeAboveFloor = Math.max(0.05, this.camera.position.y - this.home.y);
    const feetAngle = -Math.atan2(eyeAboveFloor, distance);
    const topAngle = Math.atan2(
      Math.max(0.05, this.currentHeight + 0.1 - eyeAboveFloor),
      distance,
    );
    const fovRad = this.camera.fov * DEG2RAD;
    // Hat top must sit at least 7% below the top edge of the viewport.
    const maxSpan = (0.5 - 0.07) * fovRad;
    let target = feetAngle;
    if (topAngle - feetAngle > maxSpan) target = topAngle - maxSpan;
    this.pitch = clamp(target, PITCH_MIN, PITCH_MAX);
  }

  // ======================================================================
  // Lighting helpers
  // ======================================================================

  private positionLightsDefault(): void {
    this.keyLight.position.set(-2.4, 4.2, 2.6);
    this.keyLight.target.position.set(0, 0.95, 0);
    this.rimLight.position.set(2.2, 2.8, -3.6);
    this.rimLight.target.position.set(0, 0.95, 0);
    this.fillLight.position.set(2.8, 1.7, 2.2);
    this.fillLight.target.position.set(0, 0.95, 0);
    this.warmLight.position.set(-1.6, 0.9, 1.6);
    this.keyLight.target.updateMatrixWorld();
    this.rimLight.target.updateMatrixWorld();
    this.fillLight.target.updateMatrixWorld();
  }

  /**
   * Builds a small portrait lighting rig around Santa's home position. The
   * viewer direction is (fx, fz); right on screen is (-fz, fx).
   */
  private positionLightsAtHome(fx: number, fz: number, rightX: number, rightZ: number): void {
    const { x, y, z } = this.home;

    // Warm key from the camera's upper-left.
    this.keyLight.position.set(
      x - rightX * 2.15 - fx * 2.1,
      y + 3.85,
      z - rightZ * 2.15 - fz * 2.1,
    );
    this.keyLight.target.position.set(x, y + 0.95, z);

    // Cool rim from behind-right for a crisp silhouette.
    this.rimLight.position.set(
      x + rightX * 1.9 + fx * 2.6,
      y + 2.85,
      z + rightZ * 1.9 + fz * 2.6,
    );
    this.rimLight.target.position.set(x, y + 1.0, z);

    // Gentle neutral fill from camera-right.
    this.fillLight.position.set(
      x + rightX * 3.0 - fx * 1.6,
      y + 1.8,
      z + rightZ * 3.0 - fz * 1.6,
    );
    this.fillLight.target.position.set(x, y + 0.9, z);

    // A small warm room-like bounce near the floor.
    this.warmLight.position.set(x - rightX * 1.5 - fx * 1.5, y + 0.85, z - rightZ * 1.5 - fz * 1.5);
    this.warmLight.intensity = 2.0;
    this.keyLight.intensity = 2.7;
    this.rimLight.intensity = 2.15;
    this.fillLight.intensity = 0.55;

    this.keyLight.target.updateMatrixWorld();
    this.rimLight.target.updateMatrixWorld();
    this.fillLight.target.updateMatrixWorld();
    this.keyLight.updateMatrixWorld();
    this.rimLight.updateMatrixWorld();
    this.fillLight.updateMatrixWorld();
  }

  // ======================================================================
  // Input (fallback camera / demo mode)
  // ======================================================================

  private get canDragLook(): boolean {
    return this.mode !== 'xr' && !this.orientationActive && this.phase !== 'starting';
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.disposed || this.mode === 'xr') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.pointerId = event.pointerId;
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
    this.pointerLastX = event.clientX;
    this.pointerLastY = event.clientY;
    this.pointerMoved = false;
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is not essential
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId || this.disposed) return;
    const dx = event.clientX - this.pointerLastX;
    const dy = event.clientY - this.pointerLastY;
    this.pointerLastX = event.clientX;
    this.pointerLastY = event.clientY;

    const totalMove = Math.hypot(
      event.clientX - this.pointerStartX,
      event.clientY - this.pointerStartY,
    );
    if (totalMove > 8) this.pointerMoved = true;

    if (this.canDragLook && this.pointerMoved) {
      this.yaw -= dx * DRAG_SENSITIVITY;
      this.pitch -= dy * DRAG_SENSITIVITY;
      this.pitch = clamp(this.pitch, PITCH_MIN, PITCH_MAX);
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId || this.disposed) return;
    const moved =
      this.pointerMoved ||
      Math.hypot(event.clientX - this.pointerStartX, event.clientY - this.pointerStartY) > 10;
    this.pointerId = null;
    try {
      this.canvas.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (!moved) this.handleTap();
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId) return;
    this.pointerId = null;
  };

  private handleTap(): void {
    if (this.mode === 'xr') return;
    if (this.phase === 'scanning' && this.hasHit) {
      this.placeSantaAtHit(false);
      return;
    }
    if (this.phase === 'tuning' && this.moveMode && this.hasHit) {
      this.placeSantaAtHit(true);
    }
  }

  // ======================================================================
  // Resize / visibility
  // ======================================================================

  private readonly onResize = (): void => {
    this.resize();
  };

  private resize(): void {
    if (this.disposed) return;
    if (this.renderer.xr.isPresenting || this.mode === 'xr') return;

    const width = this.host.clientWidth || window.innerWidth;
    const height = this.host.clientHeight || window.innerHeight;
    if (width <= 0 || height <= 0) return;

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;

    if (this.mode === 'camera') {
      this.camera.fov = computeCoverVerticalFov({
        videoWidth: this.video.videoWidth,
        videoHeight: this.video.videoHeight,
        viewWidth: width,
        viewHeight: height,
      });
    } else {
      this.camera.fov = computeDemoFov(width, height);
    }
    this.camera.updateProjectionMatrix();
  }

  private readonly onVisibilityChange = (): void => {
    if (this.disposed) return;
    // Hidden tabs pause the camera feed; forget the stale reference frame and
    // any tracked velocity so returning to the tab does not jump the camera.
    this.translationTracker.reset();
    if (document.visibilityState !== 'visible') return;
    if (this.video.srcObject && this.video.paused && this.mode === 'camera') {
      void this.video.play().catch(() => undefined);
    }
  };
}

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();

// Re-exported for tests / diagnostics without exposing engine internals.
export type { CameraErrorCode };
