import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Disposables = Array<{ dispose: () => void }>;
export type Point = [number, number, number];
/** u0, v0, u1, v1 */
export type UvRect = [number, number, number, number];

const _color = new THREE.Color();
const finite = (v: number): number => (Number.isFinite(v) ? v : 0);

/** Kumpulan quad jadi satu geometri. Sudut: kiri-bawah, kanan-bawah, kanan-atas, kiri-atas dilihat dari depan. */
export class Quads {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  add(a: Point, b: Point, c: Point, d: Point, color = 0xffffff, uvs?: number[]): void {
    const base = this.pos.length / 3;
    for (const p of [a, b, c, d]) this.pos.push(finite(p[0]), finite(p[1]), finite(p[2]));
    this.uv.push(...(uvs ?? [0, 0, 1, 0, 1, 1, 0, 1]));
    _color.setHex(color);
    for (let i = 0; i < 4; i++) this.col.push(_color.r, _color.g, _color.b);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  rect(a: Point, b: Point, c: Point, d: Point, [u0, v0, u1, v1]: UvRect, color = 0xffffff): void {
    this.add(a, b, c, d, color, [u0, v0, u1, v0, u1, v1, u0, v1]);
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx);
    geo.computeVertexNormals();
    return geo;
  }
}

/** Menggabungkan benda padat berwarna menjadi satu mesh (satu draw call). */
export class Baker {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly pos = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);

  /** Geometri sumber ikut dibuang di sini. */
  add(source: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rotY = 0): void {
    const geo = source.index ? source.toNonIndexed() : source.clone();
    source.dispose();
    geo.deleteAttribute('uv');
    this.matrix.compose(this.pos.set(x, y, z), this.quat.setFromAxisAngle(this.up, rotY), this.one);
    geo.applyMatrix4(this.matrix);
    _color.setHex(color);
    const colors = new Float32Array(geo.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) _color.toArray(colors, i);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(geo);
  }

  box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rotY = 0): void {
    this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rotY);
  }

  build(group: THREE.Group, disposables: Disposables, castShadow = true): void {
    if (this.parts.length === 0) return;
    const geo = mergeGeometries(this.parts);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    mat.userData.surface = 'concrete';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo, mat);
  }
}

export function canvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
  repeat = false
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (ctx) draw(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function addMesh(
  group: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  disposables: Disposables
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  group.add(mesh);
  disposables.push(geo, mat);
  return mesh;
}
