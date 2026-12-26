import * as THREE from 'three';
import { surfaceUniforms } from './Surface';

/**
 * Pantulan dunia di bodi mobil, genangan, dan air: kubus lingkungan di mobil fokus, digambar satu sisi per giliran.
 * Dua kubus bergantian supaya yang sedang dibaca tidak pernah yang sedang ditulis.
 */
const HEIGHT_M = 0.9;
const FAR_M = 900;

export class Reflections {
  private readonly cubes: [THREE.WebGLCubeRenderTarget, THREE.WebGLCubeRenderTarget];
  private readonly rig: THREE.CubeCamera;
  private readonly center = new THREE.Vector3();
  private drawing = 0;
  private face = 0;
  private turn = 0;

  constructor(px: number, private readonly every: number) {
    const cube = () => new THREE.WebGLCubeRenderTarget(px, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: false });
    this.cubes = [cube(), cube()];
    this.rig = new THREE.CubeCamera(0.3, FAR_M, this.cubes[0]);
    this.rig.coordinateSystem = THREE.WebGLCoordinateSystem;
    this.rig.updateCoordinateSystem();
  }

  /** `hidden` tidak ikut dipantulkan (mobil itu sendiri, hujan, uap). */
  public update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, car: THREE.Object3D, hidden: THREE.Object3D[]): void {
    if (this.turn++ % this.every !== 0) return;
    if (this.face === 0) this.center.copy(car.position).setY(car.position.y + HEIGHT_M);
    const target = this.cubes[this.drawing];
    target.texture.generateMipmaps = this.face === 5;
    this.rig.position.copy(this.center);
    this.rig.updateMatrixWorld();
    const shown = hidden.map((o) => o.visible);
    for (const o of hidden) o.visible = false;
    renderer.setRenderTarget(target, this.face);
    renderer.render(scene, this.rig.children[this.face] as THREE.PerspectiveCamera);
    renderer.setRenderTarget(null);
    hidden.forEach((o, i) => (o.visible = shown[i]));
    if (++this.face < 6) return;
    this.face = 0;
    this.drawing = 1 - this.drawing;
    surfaceUniforms.uEnv.value = target.texture;
    surfaceUniforms.uEnvPos.value.copy(this.center);
    surfaceUniforms.uEnvOn.value = 1;
  }

  public dispose(): void {
    surfaceUniforms.uEnvOn.value = 0;
    surfaceUniforms.uEnv.value = null;
    for (const c of this.cubes) c.dispose();
  }
}
