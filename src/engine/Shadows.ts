import * as THREE from 'three';

/**
 * Bayangan bertingkat: tiap lampu memegang satu kotak di sekitar mobil fokus, makin jauh makin lebar dan makin jarang diperbarui.
 * `turn` = giliran dalam putaran `every` bingkai; tingkat jauh tidak pernah digambar di bingkai yang sama (dulu tersendat).
 */
const CASCADES = [
  { halfM: 16, px: 1024, every: 1, turn: 0 },
  { halfM: 60, px: 1024, every: 2, turn: 0 },
  { halfM: 230, px: 1024, every: 6, turn: 3 },
];
/** Jarak lampu: cukup untuk memuat tribun dan pohon tertinggi di kotaknya. */
const sunDistance = (halfM: number) => halfM * 1.2 + 60;

// Semua lampu searah dan sewarna: tiap piksel hanya diterangi satu lampu, yaitu tingkat tertajam yang memuatnya
const LOOKUP = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow(';
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin
  .replace('DirectionalLight directionalLight;', 'DirectionalLight directionalLight;\n\tbool cascadeDone = false;\n\tbool cascadeHere = false;')
  .replace(
    LOOKUP,
    `cascadeHere = !cascadeDone && ( UNROLLED_LOOP_INDEX == NUM_DIR_LIGHT_SHADOWS - 1 || max( abs( vDirectionalShadowCoord[ i ].x - 0.5 ), abs( vDirectionalShadowCoord[ i ].y - 0.5 ) ) < 0.48 );
		cascadeDone = cascadeDone || cascadeHere;
		directLight.color *= ! cascadeHere ? 0.0 : ( directLight.visible && receiveShadow ) ? getShadow(`
  );

export class SunShadows {
  public readonly lights = CASCADES.map(({ halfM, px }) => {
    const light = new THREE.DirectionalLight();
    const { shadow } = light;
    shadow.mapSize.set(px, px);
    shadow.autoUpdate = false;
    const cam = shadow.camera;
    cam.left = cam.bottom = -halfM;
    cam.right = cam.top = halfM;
    cam.near = 1;
    cam.far = sunDistance(halfM) * 2;
    // Bias dalam meter: cukup kecil supaya bayangan menempel di ban
    shadow.bias = -(0.015 + halfM * 0.0009) / cam.far;
    shadow.normalBias = 0.012 + halfM * 0.0011;
    light.castShadow = true;
    return light;
  });
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly dir = new THREE.Vector3(0, 1, 0);
  private frame = 0;
  private count = 0;

  public addTo(scene: THREE.Scene): void {
    for (const l of this.lights) scene.add(l, l.target);
  }

  /** Banyaknya tingkat; 0 = tanpa bayangan (lampu pertama tetap menerangi). */
  public setCount(count: number): void {
    this.count = Math.min(count, CASCADES.length);
    this.lights.forEach((l, i) => (l.visible = i === 0 || i < this.count));
    this.refresh();
  }

  public setSun(color: number, intensity: number, dir: THREE.Vector3): void {
    this.dir.copy(dir);
    this.right.set(0, 1, 0).cross(dir).normalize();
    this.up.crossVectors(dir, this.right);
    this.lights.forEach((l, i) => {
      l.color.setHex(color);
      l.intensity = intensity;
      l.position.copy(dir).multiplyScalar(sunDistance(CASCADES[i].halfM)).add(l.target.position);
    });
    this.refresh();
  }

  /** Semua tingkat digambar ulang di bingkai berikutnya. */
  public refresh(): void {
    this.frame = 0;
  }

  /** Kotak bayangan mengikuti mobil, digeser per texel supaya tepinya tidak berkedip. true = tingkat jauh ikut digambar, bingkai ini berat. */
  public follow(target: THREE.Vector3): boolean {
    let heavy = false;
    for (let i = 0; i < Math.max(1, this.count); i++) {
      const { halfM, px, every, turn } = CASCADES[i];
      if (this.frame % every !== turn && this.frame !== 0) continue;
      heavy ||= i > 0;
      const texel = (halfM * 2) / px;
      const l = this.lights[i];
      const p = this.center.copy(target);
      const r = p.dot(this.right);
      const u = p.dot(this.up);
      p.addScaledVector(this.right, Math.round(r / texel) * texel - r);
      p.addScaledVector(this.up, Math.round(u / texel) * texel - u);
      l.target.position.copy(p);
      l.position.copy(this.dir).multiplyScalar(sunDistance(halfM)).add(p);
      l.shadow.needsUpdate = this.count > 0;
    }
    this.frame++;
    return heavy;
  }

  public dispose(): void {
    for (const l of this.lights) l.dispose();
  }
}
