import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SANTA_SOURCE_HEIGHT } from '../config';
import { damp, easeOutBack } from './cameraMath';
import { createGiftTagTexture } from './proceduralTextures';

/**
 * A small velvet gift box with a satin gold ribbon. It appears beside Santa and
 * stays behind after he runs away — a tangible trace of the magic.
 */
export class GiftBox {
  readonly group = new THREE.Group();
  private readonly scaleRoot = new THREE.Group();
  private readonly tag: THREE.Mesh;
  private readonly tagBaseRotation: number;
  private readonly glowLight: THREE.PointLight;
  private readonly disposables: Array<{ dispose(): void }> = [];

  private visible = false;
  private elapsed = 0;
  private glowTarget = 0;
  private glowLevel = 0;

  constructor() {
    this.group.name = 'GiftBox';
    this.group.visible = false;
    this.scaleRoot.name = 'GiftBoxScale';
    this.group.add(this.scaleRoot);

    const velvet = new THREE.MeshPhysicalMaterial({
      color: 0x7e0d22,
      roughness: 0.46,
      metalness: 0.0,
      sheen: 1,
      sheenRoughness: 0.45,
      sheenColor: new THREE.Color(0xff9a9a),
      clearcoat: 0.14,
      clearcoatRoughness: 0.5,
      envMapIntensity: 1.05,
    });
    const gold = new THREE.MeshStandardMaterial({
      color: 0xe4b15f,
      roughness: 0.24,
      metalness: 0.86,
      envMapIntensity: 1.55,
      side: THREE.DoubleSide,
    });
    this.disposables.push(velvet, gold);

    const addMesh = <T extends THREE.Mesh>(mesh: T, parent: THREE.Object3D = this.scaleRoot): T => {
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      parent.add(mesh);
      return mesh;
    };

    // Box and overhanging lid
    const bodyGeo = new RoundedBoxGeometry(0.35, 0.23, 0.35, 4, 0.02);
    const body = addMesh(new THREE.Mesh(bodyGeo, velvet));
    body.position.y = 0.125;
    const lidGeo = new RoundedBoxGeometry(0.39, 0.07, 0.39, 4, 0.018);
    const lid = addMesh(new THREE.Mesh(lidGeo, velvet));
    lid.position.y = 0.277;
    this.disposables.push(bodyGeo, lidGeo);

    const strip = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const mesh = addMesh(new THREE.Mesh(geo, gold));
      mesh.position.set(x, y, z);
      this.disposables.push(geo);
      return mesh;
    };

    const bodyHalf = 0.175;
    const lidHalf = 0.195;
    // Ribbons along Z on the body and lid
    strip(0.062, 0.006, 0.354, 0, 0.241, 0);
    strip(0.062, 0.006, 0.354, 0, -0.001, 0); // sits under the box; harmless grounding strip
    strip(0.062, 0.236, 0.006, 0, 0.12, bodyHalf + 0.001);
    strip(0.062, 0.236, 0.006, 0, 0.12, -bodyHalf - 0.001);
    // Ribbons along X on the body and lid
    strip(0.354, 0.006, 0.062, 0, 0.245, 0);
    strip(0.006, 0.236, 0.062, bodyHalf + 0.001, 0.12, 0);
    strip(0.006, 0.236, 0.062, -bodyHalf - 0.001, 0.12, 0);

    strip(0.064, 0.007, 0.396, 0, 0.313, 0);
    strip(0.064, 0.072, 0.007, 0, 0.277, lidHalf + 0.001);
    strip(0.064, 0.072, 0.007, 0, 0.277, -lidHalf - 0.001);
    strip(0.396, 0.007, 0.064, 0, 0.315, 0);
    strip(0.007, 0.072, 0.064, lidHalf + 0.001, 0.277, 0);
    strip(0.007, 0.072, 0.064, -lidHalf - 0.001, 0.277, 0);

    // Satin bow: two softly flattened loops, a knot and two tails.
    const bow = new THREE.Group();
    bow.position.set(0, 0.318, 0);
    this.scaleRoot.add(bow);
    const loopGeo = new THREE.SphereGeometry(0.072, 18, 12);
    const leftLoop = addMesh(new THREE.Mesh(loopGeo, gold), bow);
    leftLoop.position.set(-0.068, 0.05, 0.005);
    leftLoop.scale.set(1.0, 0.64, 0.36);
    leftLoop.rotation.set(0.1, 0.18, 0.55);
    const rightLoop = addMesh(new THREE.Mesh(loopGeo, gold), bow);
    rightLoop.position.set(0.068, 0.05, 0.005);
    rightLoop.scale.set(1.0, 0.64, 0.36);
    rightLoop.rotation.set(0.1, -0.18, -0.55);
    const knotGeo = new THREE.SphereGeometry(0.031, 16, 12);
    const knot = addMesh(new THREE.Mesh(knotGeo, gold), bow);
    knot.position.set(0, 0.022, 0.02);
    knot.scale.set(1.0, 0.82, 0.8);
    const tailGeo = new THREE.BoxGeometry(0.045, 0.008, 0.17);
    const leftTail = addMesh(new THREE.Mesh(tailGeo, gold), bow);
    leftTail.position.set(-0.075, 0.008, 0.085);
    leftTail.rotation.set(0.18, 0.48, 0.1);
    const rightTail = addMesh(new THREE.Mesh(tailGeo, gold), bow);
    rightTail.position.set(0.075, 0.008, 0.085);
    rightTail.rotation.set(0.18, -0.48, -0.1);
    this.disposables.push(loopGeo, knotGeo, tailGeo);

    // Paper tag hanging from the ribbon
    const tagTexture = createGiftTagTexture('Тебе', 'С Новым годом!');
    const tagGeo = new THREE.PlaneGeometry(0.175, 0.12);
    const tagMat = new THREE.MeshStandardMaterial({
      map: tagTexture,
      roughness: 0.86,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.5,
    });
    this.tag = new THREE.Mesh(tagGeo, tagMat);
    this.tag.position.set(0.115, 0.155, 0.183);
    this.tagBaseRotation = -0.11;
    this.tag.rotation.set(-0.04, 0.1, this.tagBaseRotation);
    this.tag.castShadow = false;
    this.scaleRoot.add(this.tag);
    this.disposables.push(tagTexture, tagGeo, tagMat);

    // Thin golden cord holding the tag
    const cordGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 0.12, 6);
    const cord = new THREE.Mesh(cordGeo, gold);
    cord.position.set(0.1, 0.235, 0.188);
    cord.rotation.z = -0.36;
    this.scaleRoot.add(cord);
    this.disposables.push(cordGeo);

    // Warm point light used for the finale glow.
    this.glowLight = new THREE.PointLight(0xffc46b, 0, 2.4, 2);
    this.glowLight.position.set(0, 0.42, 0.28);
    this.group.add(this.glowLight);
  }

  /** Places the gift beside Santa's home position. */
  show(x: number, z: number, yaw: number, heightMeters: number, floorY = 0): void {
    this.group.position.set(x, floorY, z);
    this.group.rotation.set(0, yaw, 0);
    this.group.scale.setScalar(heightMeters / SANTA_SOURCE_HEIGHT);
    this.group.visible = true;
    this.visible = true;
    this.elapsed = 0;
    this.glowTarget = 0;
    this.glowLevel = 0;
    this.glowLight.intensity = 0;
    this.scaleRoot.scale.setScalar(0.001);
  }

  /** Keeps the gift on the floor while its size follows the height control. */
  setHeight(heightMeters: number): void {
    this.group.scale.setScalar(heightMeters / SANTA_SOURCE_HEIGHT);
  }

  setPosition(x: number, z: number, yaw: number, floorY = 0): void {
    this.group.position.set(x, floorY, z);
    this.group.rotation.set(0, yaw, 0);
  }

  /** Starts the warm golden glow that accompanies the magical snow. */
  glowUp(): void {
    this.glowTarget = 1;
  }

  reset(): void {
    this.visible = false;
    this.group.visible = false;
    this.glowTarget = 0;
    this.glowLevel = 0;
    this.glowLight.intensity = 0;
    this.elapsed = 0;
  }

  update(dt: number, time: number): void {
    if (!this.visible) return;
    this.elapsed += dt;
    // Gift pops in slightly after Santa appears.
    const t = Math.min(1, Math.max(0, (this.elapsed - 0.18) / 0.55));
    const scale = t <= 0 ? 0.001 : easeOutBack(t, 1.8);
    this.scaleRoot.scale.setScalar(Math.max(0.001, scale));

    this.tag.rotation.z = this.tagBaseRotation + 0.055 * Math.sin(time * 1.9) * t;

    this.glowLevel = damp(this.glowLevel, this.glowTarget, 2.6, dt);
    const flicker = 0.86 + 0.14 * Math.sin(time * 6.2) * Math.sin(time * 2.7);
    this.glowLight.intensity = this.glowLevel * 2.6 * flicker;
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.group.removeFromParent();
  }
}
