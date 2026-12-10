import { HQ } from './hq.js';
import * as THREE from 'three';
import { TERRAIN_VERT, TERRAIN_FRAG } from './shaders.js';

/* ---------- CPU 噪声 ---------- */
function hash(x, y) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}
const smooth = t => t * t * (3 - 2 * t);
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = smooth(xf), v = smooth(yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, oct = 5) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * (vnoise(x * f, y * f) * 2 - 1);
    f *= 2.03; a *= 0.5;
  }
  return s;
}

// 山脊噪声：1-|n| 的平方，出锐利山脊线
function ridge(x, y, oct = 5) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(vnoise(x * f, y * f) * 2 - 1);
    s += n * n * a;
    f *= 2.07; a *= 0.5;
  }
  return s;
}

/* ---------- 山体构图（高远） ---------- */
const PEAKS = [
  { x: 0,    z: -350, h: 1.00, r: 345 },  // 主峰
  { x: -270, z: -530, h: 0.74, r: 250 },  // 后次峰
  { x: 310,  z: -490, h: 0.70, r: 240 },
  { x: -720, z: -230, h: 0.40, r: 235 },  // 左远峰
  { x: 740,  z: -270, h: 0.44, r: 240 },  // 右远峰
  { x: 250,  z: 170,  h: 0.09, r: 200 },  // 前景矮丘
  { x: -310, z: 240,  h: 0.07, r: 190 },
];

export function heightAt(x, z) {
  let mask = 0;
  for (const p of PEAKS) {
    const d = Math.hypot(x - p.x, z - p.z) / p.r;
    // 介于钟形与平台之间：宽顶但不出"墙"
    const v = Math.max(0.0, 1.0 - sstep(0.20, 1.0, d));
    mask = Math.max(mask, p.h * (v * 0.72 + Math.exp(-d * d * 3.4) * 0.28));
  }
  const base = 4 + fbm(x * 0.0028, z * 0.0028, 4) * 14;
  const r = Math.min(1.12, ridge(x * 0.0028, z * 0.0028, 5) * 2.30);
  const warp = fbm(x * 0.0011, z * 0.0011, 3) * 0.20;
  // 轮廓破碎：让山的边界不再是光滑的高斯
  const rough = fbm(x * 0.0052, z * 0.0052, 4);
  const m = Math.min(1, Math.max(0, (mask + warp * 0.08) * (0.82 + rough * 0.42)));
  let h = base + Math.pow(r, 0.92) * 580 * m;

  // 层岩叠嶂：把山体高度量化成台阶，形成"一层岩一层雾"的结构
  if (h > 55) {
    const lv = 46.0;
    const q = Math.floor(h / lv);
    const f = h / lv - q;
    const terr = (q + Math.pow(f, 3.4)) * lv;
    h = h * 0.28 + terr * 0.72;
  }
  return h;
}

/* ---------- 构建地形 ---------- */
export function createTerrain() {
  const SIZE = 3200, SEG = HQ.terrainSeg;

  let geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let h = heightAt(x, z);
    const d = Math.max(Math.abs(x), Math.abs(z)) / (SIZE * 0.5);
    if (d > 0.52) {
      const k = Math.min(1, (d - 0.52) / 0.48);
      h = h * (1 - k * 1.0) - k * 180;
    }
    pos.setY(i, h);
  }
  pos.needsUpdate = true;

  // 拆分顶点 → 平面着色：每个三角面成为一块"斧劈皴"
  geo = geo.toNonIndexed();
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    vertexShader: TERRAIN_VERT,
    fragmentShader: TERRAIN_FRAG,
    uniforms: {
      uPaper:      { value: new THREE.Color('#F8F6EF') },
      uInkDeep:    { value: new THREE.Color('#24241F') },
      uInkMid:     { value: new THREE.Color('#7C7A70') },
      uLightDir:   { value: new THREE.Vector3(0.6, 0.7, 0.4) },
      uFogDensity: { value: 0.0008 },
      uHeightFog:  { value: 0.5 },
    },
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.layers.set(1);
  mesh.frustumCulled = false;
  return { mesh, mat };
}
