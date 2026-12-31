import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp } from '../config';
import { easeOutBack } from './cameraMath';
import { createBurlapTexture } from './proceduralTextures';

/** Local (Santa-facing) placement of the burlap toy sack on the floor. */
const SACK_X = -0.5;
const SACK_Z = 0.02;
const SACK_YAW = 0.22;

interface GiftSlot {
  x: number;
  z: number;
  yaw: number;
  scale: number;
  color: number;
}

/**
 * Gifts are laid out from the sack to Santa's right (viewer's left) in a loose
 * arc, so they never collide with the main gift box on his other side.
 */
const GIFT_SLOTS: readonly GiftSlot[] = [
  { x: -0.62, z: 0.38, yaw: 0.22, scale: 0.9, color: 0x8f1528 },
  { x: -0.8, z: 0.24, yaw: -0.32, scale: 0.78, color: 0x145c46 },
  { x: -0.42, z: 0.58, yaw: 0.1, scale: 0.74, color: 0x1f3d7a },
  { x: -0.7, z: 0.56, yaw: 0.45, scale: 0.84, color: 0x6b1f5e },
  { x: -0.86, z: 0.44, yaw: -0.15, scale: 0.7, color: 0x9a6a1c },
  { x: -0.54, z: 0.82, yaw: -0.22, scale: 0.66, color: 0x8f1528 },
];

interface GiftEntry {
  group: THREE.Group;
  slot: GiftSlot;
  active: boolean;
  elapsed: number;
}

/**
 * Procedural props that live in Santa's root-local space (metres before the
 * physical height scale): a tied burlap sack and the little gifts he lays out
 * of it during the "gifts" observation activity.
 */
export class SantaProps {
  readonly group = new THREE.Group();

  private readonly sack: THREE.Group;
  private readonly gifts: GiftEntry[] = [];
  private readonly disposables: Array<{ dispose(): void }> = [];
  private nextGift = 0;

  constructor() {
    this.group.name = 'SantaProps';
    this.group.visible = false;

    // --- Burlap sack --------------------------------------------------------
    this.sack = new THREE.Group();
    this.sack.name = 'SantaSack';
    this.sack.position.set(SACK_X, 0, SACK_Z);
    this.sack.rotation.y = SACK_YAW;
    this.sack.scale.set(1, 1, 0.86);
    this.group.add(this.sack);

    const burlapTexture = createBurlapTexture();
    const burlap = new THREE.MeshStandardMaterial({
      map: burlapTexture,
      color: 0xf2dfc4,
      roughness: 0.94,
      metalness: 0,
      envMapIntensity: 0.55,
      side: THREE.DoubleSide,
    });
    const rope = new THREE.MeshStandardMaterial({
      color: 0xb98a4e,
      roughness: 0.8,
      metalness: 0.05,
      envMapIntensity: 0.8,
    });
    this.disposables.push(burlapTexture, burlap, rope);

    const profile: Array<[number, number]> = [
      [0.0, 0.0],
      [0.15, 0.012],
      [0.245, 0.09],
      [0.272, 0.21],
      [0.25, 0.34],
      [0.205, 0.46],
      [0.135, 0.56],
      [0.078, 0.612],
      [0.062, 0.64],
      [0.11, 0.672],
      [0.15, 0.705],
      [0.125, 0.735],
      [0.0, 0.7],
    ];
    const sackGeo = new THREE.LatheGeometry(
      profile.map(([radius, y]) => new THREE.Vector2(radius, y)),
      20,
    );
    // Gentle handmade wobble so the sack is not a perfect solid of revolution.
    const position = sackGeo.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const angle = Math.atan2(z, x);
      const wobble = 1 + 0.055 * Math.sin(angle * 3 + y * 9) + 0.03 * Math.sin(y * 17);
      position.setXYZ(i, x * wobble, y, z * wobble);
    }
    sackGeo.computeVertexNormals();
    const sackMesh = new THREE.Mesh(sackGeo, burlap);
    sackMesh.castShadow = true;
    sackMesh.receiveShadow = false;
    this.sack.add(sackMesh);
    this.disposables.push(sackGeo);

    const ropeGeo = new THREE.TorusGeometry(0.082, 0.019, 8, 20);
    ropeGeo.rotateX(Math.PI / 2);
    const ropeMesh = new THREE.Mesh(ropeGeo, rope);
    ropeMesh.position.y = 0.628;
    ropeMesh.castShadow = true;
    this.sack.add(ropeMesh);
    this.disposables.push(ropeGeo);

    // A couple of wrapped gifts peeking out of the tied neck.
    const peekGeo = new THREE.BoxGeometry(0.085, 0.085, 0.085);
    const peekColors = [0x8f1528, 0x145c46];
    const peekPositions: Array<[number, number, number, number, number, number]> = [
      [0.045, 0.755, 0.035, 0.3, 0.5, 0.2],
      [-0.06, 0.74, -0.02, -0.25, -0.4, 0.35],
    ];
    peekPositions.forEach(([x, y, z, rx, ry, rz], index) => {
      const material = new THREE.MeshPhysicalMaterial({
        color: peekColors[index],
        roughness: 0.5,
        metalness: 0,
        sheen: 0.8,
        sheenColor: new THREE.Color(0xff9a9a),
      });
      const mesh = new THREE.Mesh(peekGeo, material);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = true;
      this.sack.add(mesh);
      this.disposables.push(material);
    });
    this.disposables.push(peekGeo);

    // A stitched patch on the front of the sack.
    const patchGeo = new THREE.PlaneGeometry(0.11, 0.085);
    const patchMat = new THREE.MeshStandardMaterial({
      color: 0x6f4a2c,
      roughness: 0.95,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const patch = new THREE.Mesh(patchGeo, patchMat);
    patch.position.set(0.02, 0.3, 0.236);
    patch.rotation.set(-0.08, 0.05, -0.12);
    this.sack.add(patch);
    this.disposables.push(patchGeo, patchMat);

    // --- Shared gift geometry & materials ----------------------------------
    const bodyGeo = new RoundedBoxGeometry(0.24, 0.17, 0.24, 3, 0.016);
    const lidGeo = new RoundedBoxGeometry(0.268, 0.055, 0.268, 3, 0.014);
    const ribbonGeo = new THREE.BoxGeometry(0.046, 0.006, 0.246);
    const ribbonSideGeo = new THREE.BoxGeometry(0.046, 0.176, 0.006);
    const bowGeo = new THREE.SphereGeometry(0.055, 12, 9);
    const knotGeo = new THREE.SphereGeometry(0.025, 10, 8);
    this.disposables.push(bodyGeo, lidGeo, ribbonGeo, ribbonSideGeo, bowGeo, knotGeo);

    const gold = new THREE.MeshStandardMaterial({
      color: 0xe4b15f,
      roughness: 0.26,
      metalness: 0.82,
      envMapIntensity: 1.4,
    });
    this.disposables.push(gold);

    const velvetCache = new Map<number, THREE.MeshPhysicalMaterial>();
    const velvetFor = (color: number) => {
      let material = velvetCache.get(color);
      if (!material) {
        material = new THREE.MeshPhysicalMaterial({
          color,
          roughness: 0.48,
          metalness: 0,
          sheen: 0.9,
          sheenRoughness: 0.5,
          sheenColor: new THREE.Color(0xffb0a0),
          clearcoat: 0.12,
          clearcoatRoughness: 0.55,
          envMapIntensity: 1,
        });
        velvetCache.set(color, material);
        this.disposables.push(material);
      }
      return material;
    };

    const addMesh = <T extends THREE.Mesh>(mesh: T, parent: THREE.Object3D): T => {
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      parent.add(mesh);
      return mesh;
    };

    for (const slot of GIFT_SLOTS) {
      const group = new THREE.Group();
      group.position.set(slot.x, 0, slot.z);
      group.rotation.y = slot.yaw;
      group.scale.setScalar(0.001);
      group.visible = false;
      this.group.add(group);

      const velvet = velvetFor(slot.color);
      const body = addMesh(new THREE.Mesh(bodyGeo, velvet), group);
      body.position.y = 0.085;
      const lid = addMesh(new THREE.Mesh(lidGeo, velvet), group);
      lid.position.y = 0.1975;

      // Ribbons across the lid and down the four sides of the box.
      const topA = addMesh(new THREE.Mesh(ribbonGeo, gold), group);
      topA.position.y = 0.2275;
      const topB = topA.clone();
      topB.rotation.y = Math.PI / 2;
      group.add(topB);
      for (const side of [-1, 1]) {
        const front = addMesh(new THREE.Mesh(ribbonSideGeo, gold), group);
        front.position.set(0, 0.088, side * 0.12);
        const right = addMesh(new THREE.Mesh(ribbonSideGeo, gold), group);
        right.rotation.y = Math.PI / 2;
        right.position.set(side * 0.12, 0.088, 0);
      }

      const bow = new THREE.Group();
      bow.position.y = 0.232;
      group.add(bow);
      const leftLoop = addMesh(new THREE.Mesh(bowGeo, gold), bow);
      leftLoop.position.set(-0.048, 0.03, 0);
      leftLoop.scale.set(1, 0.62, 0.38);
      leftLoop.rotation.z = 0.55;
      const rightLoop = addMesh(new THREE.Mesh(bowGeo, gold), bow);
      rightLoop.position.set(0.048, 0.03, 0);
      rightLoop.scale.set(1, 0.62, 0.38);
      rightLoop.rotation.z = -0.55;
      const knot = addMesh(new THREE.Mesh(knotGeo, gold), bow);
      knot.position.y = 0.012;
      knot.scale.set(1, 0.8, 0.82);

      this.gifts.push({ group, slot, active: false, elapsed: 0 });
    }
  }

  /** Shows the sack and clears all laid-out gifts (new placement / round). */
  reset(): void {
    this.group.visible = true;
    this.nextGift = 0;
    for (const gift of this.gifts) {
      gift.active = false;
      gift.elapsed = 0;
      gift.group.visible = false;
      gift.group.scale.setScalar(0.001);
    }
  }

  /** Hides props completely (Santa is hidden or gone). */
  hide(): void {
    this.group.visible = false;
  }

  /** Pops the next gift out of the sack onto its floor spot. */
  layNextGift(): boolean {
    if (this.nextGift >= this.gifts.length) return false;
    const gift = this.gifts[this.nextGift++];
    gift.active = true;
    gift.elapsed = 0;
    gift.group.visible = true;
    gift.group.scale.setScalar(0.001);
    return true;
  }

  get laidCount(): number {
    return this.nextGift;
  }

  update(dt: number): void {
    if (!this.group.visible) return;
    for (const gift of this.gifts) {
      if (!gift.active) continue;
      gift.elapsed += dt;
      const raw = clamp(gift.elapsed / 0.52, 0, 1);
      const pop = easeOutBack(raw, 1.7);
      gift.group.scale.setScalar(Math.max(0.001, gift.slot.scale * pop));
      // Tiny settle wobble right after the pop.
      gift.group.rotation.z = Math.sin(raw * Math.PI * 3) * 0.045 * (1 - raw);
    }
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.group.removeFromParent();
  }
}
