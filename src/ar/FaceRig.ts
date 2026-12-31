import * as THREE from 'three';

/**
 * Procedural facial expressions for the Santa model.
 *
 * The source GLB has no morph targets and no face bones: the eyes, brows and
 * mouth are baked into the single skinned mesh. To give Santa readable
 * emotions we parent a handful of small "decal" meshes to the `Head` bone:
 * sculpted curved patches with canvas textures that sit a few millimetres in
 * front of the existing features. They cover the baked-in eyes and mouth with
 * matching skin tone and draw animated eyes, bushy eyebrows and a mouth that
 * can pop open in surprise, narrow into a sly squint or grin while he casts.
 */

export type FaceExpression = 'calm' | 'focused' | 'startled' | 'casting';

interface EyeState {
  /** Vertical opening, 0 = closed, 1 = wide-eyed. */
  open: number;
  /** Positive rolls the opening so the inner corner drops (furrowed). */
  slant: number;
  gazeX: number;
  gazeY: number;
  iris: 'brown' | 'ice';
  pupil: number;
  /** Icy glow strength (tints the eye decal and brightens the iris). */
  glow: number;
}

interface BrowState {
  /** Vertical offset in metres (positive = surprised / raised). */
  lift: number;
  /** Positive raises the inner end (curious / worried), negative furrows it. */
  inner: number;
  /** Vertical scale, >1 = bushier. */
  heft: number;
}

interface MouthState {
  visible: boolean;
  /** Half-width in metres. */
  halfWidth: number;
  /** Opening height in metres. */
  height: number;
  /** -1 sad, 0 neutral, +1 grinning. */
  smile: number;
  /** Raises the model's left corner for a sly smirk (metres). */
  smirk: number;
  /** 0 = none, 1 = upper teeth showing. */
  teeth: number;
  /** 0 = stretched ellipse, 1 = round surprised "O". */
  round: number;
}

const EYE_CANVAS_W = 160;
const EYE_CANVAS_H = 140;
const EYE_PLANE_W = 0.05;
const EYE_PLANE_H = 0.044;

const BROW_CANVAS_W = 200;
const BROW_CANVAS_H = 120;
const BROW_PLANE_W = 0.104;
const BROW_PLANE_H = 0.056;

const MOUTH_CANVAS_W = 192;
const MOUTH_CANVAS_H = 112;
const MOUTH_PLANE_W = 0.085;
const MOUTH_PLANE_H = 0.05;

/** Skin tone sampled from the model's baked face texture under the scene lights. */
const SKIN_RGB = '243, 205, 184';
const MOUTH_SKIN_RGB = '241, 198, 177';

interface DecalTarget {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
  mesh: THREE.Mesh;
}

function createCurvedPatch(
  width: number,
  height: number,
  curvature: number,
  segments = 12,
): THREE.BufferGeometry {
  const cols = segments + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let iy = 0; iy < 2; iy++) {
    for (let ix = 0; ix <= segments; ix++) {
      const u = ix / segments;
      const v = iy;
      const x = (u - 0.5) * width;
      const y = (v - 0.5) * height;
      positions.push(x, y, -curvature * x * x);
      uvs.push(u, v);
    }
  }
  for (let ix = 0; ix < segments; ix++) {
    const a = ix;
    const b = ix + 1;
    const c = cols + ix;
    const d = cols + ix + 1;
    indices.push(a, b, c, b, d, c);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createDecal(width: number, height: number, curvature: number, canvasW: number, canvasH: number): DecalTarget {
  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(createCurvedPatch(width, height, curvature), material);
  mesh.renderOrder = 6;
  mesh.frustumCulled = false;
  return { canvas, ctx, texture, material, mesh };
}

/** Soft-edged elliptical fill whose alpha feathers out over the outer band. */
function softEllipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rgb: string,
  solidTo = 0.78,
  alpha = 1,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(${rgb}, ${alpha})`);
  gradient.addColorStop(solidTo, `rgba(${rgb}, ${alpha})`);
  gradient.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawEye(
  ctx: CanvasRenderingContext2D,
  side: -1 | 1,
  state: EyeState,
  forceClosedLine: boolean,
): void {
  const W = EYE_CANVAS_W;
  const H = EYE_CANVAS_H;
  const cx = W / 2;
  const cy = H / 2;
  ctx.clearRect(0, 0, W, H);

  // 1. Skin cover: blends over the baked-in eye and its socket.
  softEllipse(ctx, cx, cy, 76, 60, SKIN_RGB, 0.56);

  const maxRx = 53;
  const maxRy = 32;
  const open = Math.max(0, Math.min(1, state.open));
  const rx = maxRx * (0.9 + 0.1 * Math.min(1, open + 0.3));
  const ry = Math.max(1.2, maxRy * open);
  const rot = state.slant * side;

  if (forceClosedLine || open < 0.07) {
    // Closed eyelid: a soft lash line instead of an eyeball.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.strokeStyle = 'rgba(112, 68, 48, 0.85)';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-rx * 0.94, 1.5);
    ctx.quadraticCurveTo(0, 6.5, rx * 0.94, 1.5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 236, 220, 0.35)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.8, -2.5);
    ctx.quadraticCurveTo(0, 1.5, rx * 0.8, -2.5);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 2. Eye opening.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#f5eee6';
  ctx.fill();

  ctx.save();
  ctx.clip();

  // Sclera shading: slightly warmer/darker toward the lids.
  const scleraShade = ctx.createLinearGradient(0, -ry, 0, ry);
  scleraShade.addColorStop(0, 'rgba(138, 96, 82, 0.38)');
  scleraShade.addColorStop(0.34, 'rgba(200, 170, 156, 0.08)');
  scleraShade.addColorStop(0.62, 'rgba(255, 250, 244, 0)');
  scleraShade.addColorStop(1, 'rgba(160, 118, 100, 0.22)');
  ctx.fillStyle = scleraShade;
  ctx.fillRect(-rx, -ry, rx * 2, ry * 2);

  const ix = state.gazeX * 10;
  const iy = state.gazeY * 4;
  const irisR = 19.5;

  if (state.iris === 'ice') {
    // Magical icy iris with a bright frozen core.
    const halo = ctx.createRadialGradient(ix, iy, 4, ix, iy, irisR * 2.4);
    halo.addColorStop(0, `rgba(150, 232, 255, ${0.5 + 0.3 * state.glow})`);
    halo.addColorStop(0.55, 'rgba(90, 190, 255, 0.28)');
    halo.addColorStop(1, 'rgba(90, 190, 255, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(ix, iy, irisR * 2.4, 0, Math.PI * 2);
    ctx.fill();

    const irisGrad = ctx.createRadialGradient(ix - 3, iy - 3, 1, ix, iy, irisR);
    irisGrad.addColorStop(0, '#f2fdff');
    irisGrad.addColorStop(0.35, '#a8ecff');
    irisGrad.addColorStop(0.72, '#43a9ef');
    irisGrad.addColorStop(1, '#1555a8');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ix, iy, irisR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(12, 52, 116, 0.85)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  } else {
    const irisGrad = ctx.createRadialGradient(ix - 3, iy - 4, 1, ix, iy, irisR);
    irisGrad.addColorStop(0, '#b77a4c');
    irisGrad.addColorStop(0.45, '#8e5749');
    irisGrad.addColorStop(0.8, '#5e2f24');
    irisGrad.addColorStop(1, '#34170f');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ix, iy, irisR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(42, 18, 12, 0.9)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  // Pupil.
  const pupilR = 8.6 * state.pupil;
  ctx.fillStyle = state.iris === 'ice' ? '#0a2138' : '#150b08';
  ctx.beginPath();
  ctx.arc(ix, iy, pupilR, 0, Math.PI * 2);
  ctx.fill();

  // Catchlights.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.beginPath();
  ctx.arc(ix - 6.5, iy - 7, 4.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.beginPath();
  ctx.arc(ix + 6, iy + 6.5, 2.1, 0, Math.PI * 2);
  ctx.fill();

  // Upper lid shadow cast onto the eyeball.
  const lidShade = ctx.createLinearGradient(0, -ry, 0, ry * 0.25);
  lidShade.addColorStop(0, 'rgba(52, 26, 18, 0.56)');
  lidShade.addColorStop(1, 'rgba(52, 26, 18, 0)');
  ctx.fillStyle = lidShade;
  ctx.fillRect(-rx, -ry, rx * 2, ry * 1.25);
  ctx.restore();

  // 3. Lash line / lid contour.
  ctx.strokeStyle = 'rgba(96, 54, 38, 0.78)';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, Math.PI * 1.04, Math.PI * 1.96);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(122, 76, 58, 0.4)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, Math.PI * 0.12, Math.PI * 0.88);
  ctx.stroke();
  ctx.restore();
}

function drawBrow(ctx: CanvasRenderingContext2D): void {
  const W = BROW_CANVAS_W;
  const H = BROW_CANVAS_H;
  const cx = W / 2;
  const cy = H / 2;
  ctx.clearRect(0, 0, W, H);

  // Cover the baked-in brow with a soft patch of forehead skin so the new
  // movable brow reads as the only brow. Canvas y = cy maps to world y 1.6235.
  softEllipse(ctx, cx, cy, 96, 54, '239, 214, 196', 0.68);
  // Blend the patch into the slightly warmer skin near the hat's fur trim.
  softEllipse(ctx, cx, cy - 26, 88, 26, '236, 208, 190', 0.5, 0.55);

  // Deterministic pseudo-random hair strokes so the brow looks bushy.
  let seed = 0x51a7c0de;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Arch path: inner end at x≈26, peaks gently around x≈108, outer end x≈176.
  const curve = (t: number): [number, number] => {
    const x = 26 + t * 150;
    const arch = Math.sin(Math.PI * Math.pow(t, 0.9));
    return [x, 64 - arch * 15];
  };

  const strokeAlong = (
    offset: number,
    start: number,
    end: number,
    width: number,
    color: string,
  ) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    const steps = Math.max(6, Math.ceil((end - start) * 22));
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const t = start + ((end - start) * i) / steps;
      const [x, y] = curve(t);
      if (i === 0) ctx.moveTo(x, y + offset);
      else ctx.lineTo(x, y + offset);
    }
    ctx.stroke();
  };

  // Soft shadow cast onto the forehead.
  ctx.save();
  ctx.filter = 'blur(2.5px)';
  strokeAlong(5, 0.04, 0.96, 16, 'rgba(112, 76, 58, 0.4)');
  ctx.restore();

  // Full opaque bushy volume, tapered at both tips.
  strokeAlong(0, 0.02, 0.36, 19, '#f4f0e7');
  strokeAlong(0.5, 0.26, 0.74, 23, '#f6f2ea');
  strokeAlong(0, 0.64, 0.98, 19, '#f4f0e7');
  strokeAlong(-1, 0.06, 0.94, 13, '#fbf8f2');

  // Individual hair clumps layered over the core.
  const hairColors = ['#ffffff', '#faf7f0', '#ece6db', '#ddd5c7', '#d2c9ba'];
  for (let i = 0; i < 110; i++) {
    const t = 0.03 + rnd() * 0.94;
    const [x, y] = curve(t);
    const along = (rnd() - 0.5) * 22;
    const offset = (rnd() - 0.5) * 15;
    const len = 5 + rnd() * 8;
    const slope = (rnd() - 0.5) * 0.8 + (t < 0.5 ? 0.3 : -0.3);
    ctx.strokeStyle = hairColors[Math.floor(rnd() * hairColors.length)];
    ctx.lineWidth = 1.4 + rnd() * 1.8;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.5 + rnd() * 0.45;
    ctx.beginPath();
    ctx.moveTo(x + along - len * 0.5, y + offset - slope * len * 0.5);
    ctx.lineTo(x + along + len * 0.5, y + offset + slope * len * 0.5);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawMouth(ctx: CanvasRenderingContext2D, state: MouthState): void {
  const W = MOUTH_CANVAS_W;
  const H = MOUTH_CANVAS_H;
  const cx = W / 2;
  const cy = H / 2 + 2;
  ctx.clearRect(0, 0, W, H);
  if (!state.visible) return;

  // Skin cover over the baked-in smile. The baked lips are ~62 px wide in
  // this canvas, so a soft 88 x 40 px ellipse hides them completely.
  softEllipse(ctx, cx, cy, 92, 42, MOUTH_SKIN_RGB, 0.66);
  // A hint of rosy warmth where the lips were.
  softEllipse(ctx, cx, cy + 4, 56, 22, '236, 170, 150', 0.5, 0.35);

  const pxPerMeterX = W / MOUTH_PLANE_W;
  const pxPerMeterY = H / MOUTH_PLANE_H;
  const rx = Math.max(8, state.halfWidth * pxPerMeterX);
  const ry = Math.max(3, state.height * 0.5 * pxPerMeterY);
  const smile = state.smile;
  const smirk = state.smirk * pxPerMeterX;

  // Mouth outline: upper edge and a deeper lower arc for smiles.
  const leftY = cy - smile * ry * 0.45 - smirk;
  const rightY = cy - smile * ry * 0.45 + smirk;
  const topMidY = cy - ry * (0.55 + 0.18 * smile);
  const bottomMidY = cy + ry * (0.95 + 0.5 * Math.max(0, smile));

  const traceMouth = () => {
    ctx.beginPath();
    ctx.moveTo(cx - rx, leftY);
    ctx.quadraticCurveTo(cx - rx * 0.45, topMidY - ry * 0.1, cx, topMidY);
    ctx.quadraticCurveTo(cx + rx * 0.45, topMidY - ry * 0.1, cx + rx, rightY);
    ctx.quadraticCurveTo(cx + rx * 0.5, bottomMidY, cx, bottomMidY + ry * 0.12);
    ctx.quadraticCurveTo(cx - rx * 0.5, bottomMidY, cx - rx, leftY);
    ctx.closePath();
  };

  ctx.save();
  traceMouth();
  ctx.fillStyle = state.round > 0.5 ? '#3c0d13' : '#45101a';
  ctx.fill();

  ctx.save();
  ctx.clip();
  // Tongue / inner glow at the bottom.
  const inner = ctx.createLinearGradient(0, topMidY, 0, bottomMidY + ry * 0.2);
  inner.addColorStop(0, 'rgba(18, 4, 8, 0.85)');
  inner.addColorStop(0.55, 'rgba(92, 22, 32, 0.35)');
  inner.addColorStop(1, 'rgba(178, 62, 78, 0.55)');
  ctx.fillStyle = inner;
  ctx.fillRect(cx - rx, topMidY - ry, rx * 2, (bottomMidY - topMidY) + ry * 3);

  if (state.teeth > 0.02) {
    ctx.globalAlpha = state.teeth;
    ctx.fillStyle = '#f6efe2';
    ctx.beginPath();
    ctx.moveTo(cx - rx * 0.94, leftY - 1);
    ctx.quadraticCurveTo(cx, topMidY - ry * 0.42, cx + rx * 0.94, rightY - 1);
    ctx.lineTo(cx + rx * 0.9, rightY + ry * 0.42);
    ctx.quadraticCurveTo(cx, topMidY + ry * 0.32, cx - rx * 0.9, leftY + ry * 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    // Soft tooth gaps.
    ctx.strokeStyle = 'rgba(120, 95, 78, 0.35)';
    ctx.lineWidth = 1.4;
    const teethCount = Math.max(3, Math.round(rx / 16));
    for (let i = 1; i < teethCount; i++) {
      const t = i / teethCount;
      const x = cx - rx * 0.88 + rx * 1.76 * t;
      const yTop = topMidY + Math.sin(Math.PI * t) * ry * 0.12;
      ctx.beginPath();
      ctx.moveTo(x, yTop - ry * 0.1);
      ctx.lineTo(x, yTop + ry * 0.62);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Lip rim.
  traceMouth();
  ctx.strokeStyle = 'rgba(158, 66, 62, 0.92)';
  ctx.lineWidth = 4.6;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = 'rgba(214, 120, 106, 0.5)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
}

const EYE_LEFT = new THREE.Vector3(-0.0414, 1.593, 0.0925);
const EYE_RIGHT = new THREE.Vector3(0.0414, 1.593, 0.0925);
const BROW_LEFT = new THREE.Vector3(-0.0415, 1.6235, 0.1085);
const BROW_RIGHT = new THREE.Vector3(0.0415, 1.6235, 0.1085);
const MOUTH_POS = new THREE.Vector3(0, 1.5015, 0.1095);

const _q = new THREE.Quaternion();

export class FaceRig {
  readonly group = new THREE.Group();

  private readonly enabled: boolean;
  private readonly anchor: THREE.Group;
  private readonly eyeL: DecalTarget;
  private readonly eyeR: DecalTarget;
  private readonly browL: DecalTarget;
  private readonly browR: DecalTarget;
  private readonly mouth: DecalTarget;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly materials: THREE.Material[] = [];

  private expression: FaceExpression = 'calm';
  private expressionTime = 0;
  private idleTime = 0;
  private blinkCountdown = 2.6;
  private blinkTime = -1;

  private readonly eyeStateL: EyeState = { open: 0.68, slant: 0.04, gazeX: 0, gazeY: 0, iris: 'brown', pupil: 1, glow: 0 };
  private readonly eyeStateR: EyeState = { open: 0.68, slant: 0.04, gazeX: 0, gazeY: 0, iris: 'brown', pupil: 1, glow: 0 };
  private readonly browState: BrowState = { lift: 0, inner: 0.05, heft: 1 };
  private readonly mouthState: MouthState = {
    visible: false,
    halfWidth: 0.02,
    height: 0.01,
    smile: 0,
    smirk: 0,
    teeth: 0,
    round: 0.6,
  };
  private readonly drawCache = new Map<string, number[]>();

  constructor(modelRoot: THREE.Object3D, headBone: THREE.Bone | undefined) {
    this.group.name = 'SantaFaceRig';
    this.anchor = new THREE.Group();
    this.anchor.name = 'SantaFaceAnchor';
    this.group.add(this.anchor);

    this.eyeL = createDecal(EYE_PLANE_W, EYE_PLANE_H, 5, EYE_CANVAS_W, EYE_CANVAS_H);
    this.eyeR = createDecal(EYE_PLANE_W, EYE_PLANE_H, 5, EYE_CANVAS_W, EYE_CANVAS_H);
    this.browL = createDecal(BROW_PLANE_W, BROW_PLANE_H, 7.2, BROW_CANVAS_W, BROW_CANVAS_H);
    this.browR = createDecal(BROW_PLANE_W, BROW_PLANE_H, 7.2, BROW_CANVAS_W, BROW_CANVAS_H);
    this.browL.mesh.renderOrder = 7;
    this.browR.mesh.renderOrder = 7;
    this.mouth = createDecal(MOUTH_PLANE_W, MOUTH_PLANE_H, 4.5, MOUTH_CANVAS_W, MOUTH_CANVAS_H);

    for (const decal of [this.eyeL, this.eyeR, this.browL, this.browR, this.mouth]) {
      this.geometries.push(decal.mesh.geometry);
      this.textures.push(decal.texture);
      this.materials.push(decal.material);
      this.anchor.add(decal.mesh);
    }
    this.eyeL.mesh.position.copy(EYE_LEFT);
    this.eyeR.mesh.position.copy(EYE_RIGHT);
    this.browL.mesh.position.copy(BROW_LEFT);
    this.browR.mesh.position.copy(BROW_RIGHT);
    this.mouth.mesh.position.copy(MOUTH_POS);
    this.mouth.mesh.visible = false;
    // Mirror the right brow so the arch peak sits toward the outer end on both sides.
    this.browR.mesh.scale.x = -1;

    this.enabled = !!headBone;
    if (!headBone) {
      this.group.visible = false;
      this.syncAll(true);
      return;
    }

    // Anchor the decal group to the head bone while keeping the model's rest-pose axes.
    modelRoot.updateMatrixWorld(true);
    headBone.getWorldQuaternion(_q);
    const headScale = headBone.getWorldScale(new THREE.Vector3());
    const localOrigin = headBone.worldToLocal(new THREE.Vector3());
    this.anchor.position.copy(localOrigin);
    this.anchor.quaternion.copy(_q.invert());
    // The skeleton bones carry a 0.01 scale; undo it so decal offsets are metres.
    const invScale = 1 / Math.max(1e-6, headScale.x);
    this.anchor.scale.setScalar(invScale);
    headBone.add(this.group);
    this.syncAll(true);
  }

  setExpression(expression: FaceExpression): void {
    if (this.expression === expression && expression !== 'startled') return;
    this.expression = expression;
    this.expressionTime = 0;
    if (expression === 'calm') {
      this.blinkCountdown = 2.2 + (this.idleTime % 1.7);
      this.blinkTime = -1;
    }
  }

  reset(): void {
    this.expression = 'calm';
    this.expressionTime = 0;
    this.idleTime = 0;
    this.blinkCountdown = 2.6;
    this.blinkTime = -1;
    this.drawCache.clear();
    this.syncAll(true);
  }

  /** Advances blink/expression animation. Cheap: redraws canvases only when values change. */
  update(dt: number): void {
    if (!this.enabled) return;
    this.expressionTime += dt;
    this.idleTime += dt;

    if (this.expression === 'calm') {
      if (this.blinkTime >= 0) {
        this.blinkTime += dt;
        if (this.blinkTime > 0.17) this.blinkTime = -1;
      } else {
        this.blinkCountdown -= dt;
        if (this.blinkCountdown <= 0) {
          this.blinkTime = 0;
          this.blinkCountdown = 2.6 + ((Math.sin(this.idleTime * 12.9898) * 43758.5453) % 1 + 1) % 1 * 2.8;
        }
      }
    }
    this.syncAll(false);
  }

  private syncAll(force: boolean): void {
    const t = this.expressionTime;
    const idle = this.idleTime;
    const eyeL = this.eyeStateL;
    const eyeR = this.eyeStateR;
    const brow = this.browState;
    const mouth = this.mouthState;

    let closedLine = false;

    if (this.expression === 'calm') {
      const openBase = 0.68;
      let open = openBase;
      if (this.blinkTime >= 0) {
        const b = this.blinkTime / 0.17;
        const closure = b < 0.42 ? b / 0.42 : 1 - (b - 0.42) / 0.58;
        open = openBase * (1 - Math.max(0, Math.min(1, closure)) * 0.96);
        closedLine = open < 0.07;
      }
      const gaze = Math.sin(idle * 0.55 + 0.7) * 0.55 + Math.sin(idle * 0.23) * 0.25;
      for (const eye of [eyeL, eyeR]) {
        eye.open = open;
        eye.slant = -0.02;
        eye.gazeX = Math.max(-0.8, Math.min(0.8, gaze));
        eye.gazeY = -0.05 + 0.08 * Math.sin(idle * 0.4);
        eye.iris = 'brown';
        eye.pupil = 1;
        eye.glow = 0;
      }
      // Slightly raised inner brow = suspicious "who is there?" look.
      brow.lift = 0.0008 * Math.sin(idle * 0.9) + 0.0004;
      brow.inner = 0.07 + 0.025 * Math.sin(idle * 0.7 + 0.4);
      brow.heft = 1;
      mouth.visible = false;
    } else if (this.expression === 'focused') {
      // Absorbed in his own activity: eyes lowered toward his hands, relaxed
      // brows and a soft, content half-smile from the baked face texture.
      const slow = Math.sin(idle * 1.15);
      const breathe = Math.sin(idle * 2.05 + 0.4);
      for (const eye of [eyeL, eyeR]) {
        eye.open = 0.56 + 0.025 * breathe;
        eye.slant = -0.015;
        eye.gazeX = 0.06 * slow;
        eye.gazeY = 0.58 + 0.08 * Math.sin(idle * 0.85);
        eye.iris = 'brown';
        eye.pupil = 1;
        eye.glow = 0;
      }
      closedLine = false;
      brow.lift = -0.0012 + 0.0007 * slow;
      brow.inner = 0.02 + 0.015 * Math.sin(idle * 0.7);
      brow.heft = 1;
      mouth.visible = false;
    } else if (this.expression === 'startled') {
      const pop = 1 - Math.exp(-t * 26);
      const settle = 1 + 0.06 * Math.sin(t * 16) * Math.exp(-t * 2.2);
      const jitter = Math.sin(t * 46) * Math.exp(-t * 3.2) * 0.02;
      for (const eye of [eyeL, eyeR]) {
        eye.open = Math.min(1, (0.68 + 0.4 * pop) * settle);
        eye.slant = -0.05;
        eye.gazeX = 0 + jitter;
        eye.gazeY = -0.08;
        eye.iris = 'brown';
        eye.pupil = 1 - 0.36 * pop;
        eye.glow = 0;
      }
      closedLine = false;
      brow.lift = 0.0135 * pop;
      brow.inner = 0.03 + 0.035 * pop;
      brow.heft = 1.06;
      mouth.visible = true;
      mouth.halfWidth = 0.0105 + 0.0045 * pop;
      mouth.height = 0.005 + 0.019 * pop;
      mouth.smile = 0;
      mouth.smirk = 0;
      mouth.teeth = 0;
      mouth.round = 0.9;
    } else {
      // casting: determined, sly and glowing with icy magic.
      const rise = Math.min(1, t / 0.28);
      const eased = rise * rise * (3 - 2 * rise);
      const pulse = 0.5 + 0.5 * Math.sin(t * 8.5);
      for (const eye of [eyeL, eyeR]) {
        eye.open = 0.68 + (0.42 + 0.04 * pulse - 0.68) * eased;
        eye.slant = 0.16 * eased;
        eye.gazeX = 0;
        eye.gazeY = -0.04;
        eye.iris = 'ice';
        eye.pupil = 1 - 0.1 * eased;
        eye.glow = eased * (0.78 + 0.22 * pulse);
      }
      closedLine = false;
      brow.lift = -0.004 * eased;
      brow.inner = 0.07 - 0.4 * eased;
      brow.heft = 1 + 0.12 * eased;
      mouth.visible = true;
      mouth.halfWidth = 0.0105 + (0.031 - 0.0105) * eased;
      mouth.height = 0.019 + (0.0215 - 0.019) * eased + 0.002 * Math.sin(t * 9) * eased;
      mouth.smile = 0.35 + 0.55 * eased;
      mouth.smirk = 0.0015 + 0.0025 * eased;
      mouth.teeth = 0.92 * eased;
      mouth.round = 0.9 * (1 - eased);
    }

    this.applyEyes(eyeL, -1, closedLine, force);
    this.applyEyes(eyeR, 1, closedLine, force);
    this.applyBrows(brow, force);
    this.applyMouth(mouth, force);
  }

  private changed(key: string, values: number[], eps = 0.02, force = false): boolean {
    if (force) {
      this.drawCache.set(key, values);
      return true;
    }
    const previous = this.drawCache.get(key);
    if (!previous) {
      this.drawCache.set(key, values);
      return true;
    }
    for (let i = 0; i < values.length; i++) {
      if (Math.abs(values[i] - previous[i]) > eps) {
        this.drawCache.set(key, values);
        return true;
      }
    }
    return false;
  }

  private applyEyes(state: EyeState, side: -1 | 1, closedLine: boolean, force: boolean): void {
    const target = side < 0 ? this.eyeL : this.eyeR;
    const values = [state.open, state.slant, state.gazeX, state.gazeY, state.pupil, state.glow, closedLine ? 1 : 0, state.iris === 'ice' ? 1 : 0];
    if (this.changed(`eye${side}`, values, 0.012, force)) {
      drawEye(target.ctx, side, state, closedLine);
      target.texture.needsUpdate = true;
    }
    // Icy iris gets a cool tint so it reads even at a distance.
    target.material.color.setRGB(1 - 0.12 * state.glow, 1 - 0.03 * state.glow, 1);
  }

  private applyBrows(state: BrowState, force: boolean): void {
    const values = [state.lift, state.inner, state.heft];
    if (this.changed('brow', values, 0.0004, force)) {
      drawBrow(this.browL.ctx);
      this.browL.texture.needsUpdate = true;
      drawBrow(this.browR.ctx);
      this.browR.texture.needsUpdate = true;
    }
    const lift = state.lift;
    // Inner ends: for the left brow (image left) the inner end is +X, for the
    // right brow it is -X, so the rolls have opposite signs.
    this.browL.mesh.position.y = BROW_LEFT.y + lift;
    this.browR.mesh.position.y = BROW_RIGHT.y + lift;
    this.browL.mesh.rotation.z = state.inner;
    this.browR.mesh.rotation.z = -state.inner;
    this.browL.mesh.scale.y = state.heft;
    this.browR.mesh.scale.y = state.heft;
  }

  private applyMouth(state: MouthState, force: boolean): void {
    const values = [
      state.visible ? 1 : 0,
      state.halfWidth,
      state.height,
      state.smile,
      state.smirk,
      state.teeth,
      state.round,
    ];
    if (this.changed('mouth', values, 0.0008, force)) {
      drawMouth(this.mouth.ctx, state);
      this.mouth.texture.needsUpdate = true;
    }
    this.mouth.mesh.visible = state.visible;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const item of this.geometries) item.dispose();
    for (const item of this.textures) item.dispose();
    for (const item of this.materials) item.dispose();
  }
}
