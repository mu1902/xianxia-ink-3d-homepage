import { HQ } from './hq.js';
import * as THREE from 'three';

/*
 * 飞鸟：让天上有活物。
 *
 * 国画里的鸟是「两点焦墨 + 一道折」——不是鸟的模型，是笔。
 * 所以这里每只鸟只有两片三角翼，靠扇动和轨迹读出「活」，
 * 一旦做成有身体有头的模型，反而会在这个墨色体系里穿帮。
 *
 * 数量随天气与昼夜变：晴多、雨雪少、夜里只剩几只归鸟。
 */

const VERT = /* glsl */`
varying vec3 vNormalW;
varying vec3 vWorld;
void main(){
  #ifdef USE_INSTANCING
    mat4 im = instanceMatrix;
  #else
    mat4 im = mat4(1.0);
  #endif
  vec4 wp = modelMatrix * im * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(im) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform float uOpacity;
varying vec3 vNormalW;
varying vec3 vWorld;

void main(){
  // 鸟是点景里最浓的一档：焦墨，不参与山体墨阶
  vec3 col = uInkDeep;

  // 纸色雾：千米外的鸟必须淡下去，否则像贴在前景的纸屑。
  // 系数不能太高 —— 0.00042 时 1500m 处已经淡掉一半，鸟直接「化」进纸里。
  float d = length(vWorld - cameraPosition);
  float fog = 1.0 - exp(-pow(d * 0.00026, 1.6));
  col = mix(col, uPaper, clamp(fog, 0.0, 0.52));

  gl_FragColor = vec4(col, uOpacity);
}`;

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 一片翼：根部在原点，翼尖向 -x，略向后掠
function wingGeometry() {
  const g = new THREE.BufferGeometry();
  // 两段：内翼 + 外翼，外翼略下折 → 远看就是「一道折」
  const v = new Float32Array([
     0.00, 0.00, 0.00,   -0.62, 0.10,  0.16,   -0.30, 0.00, -0.34,
    -0.62, 0.10, 0.16,   -1.00, -0.06, 0.30,   -0.74, 0.02, -0.12,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * @param {object} o  paper / inkMid / inkDeep
 * @returns { group, mats, apply(state), update(t) }
 */
export function createBirds(o) {
  const group = new THREE.Group();
  const paper = o.paper;
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uPaper:   { value: paper },
      uInkDeep: { value: o.inkDeep },
      uInkMid:  { value: o.inkMid },
      uOpacity: { value: 0.86 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const rng = rngFrom(20261126);
  const geo = wingGeometry();
  const N = Math.round(14 * HQ.densityK);
  const birds = [];

  for (let i = 0; i < N; i++) {
    const g = new THREE.Group();
    const L = new THREE.Mesh(geo, mat);
    const R = new THREE.Mesh(geo, mat);
    R.scale.x = -1;                       // 镜像成右翼
    g.add(L, R);

    // 每只鸟一条独立的椭圆航线，高度、半径、周期都不同 —— 
    // 同一周期会让整群鸟像一块板子在转
    const b = {
      g, L, R,
      cx: (rng() - 0.5) * 1100,
      cz: 280 + (rng() - 0.5) * 720,     // 靠前一些：2600m 外的鸟只剩一个亚像素
      rx: 260 + rng() * 520,
      rz: 200 + rng() * 420,
      y: 560 + rng() * 380,
      yAmp: 12 + rng() * 26,
      speed: (0.035 + rng() * 0.055) * (rng() < 0.5 ? -1 : 1),
      phase: rng() * 6.283,
      flap: 2.4 + rng() * 2.2,
      // 翼展 = 2×scale（几何翼尖在 ±1）。1500m 外 1m 只有 0.4px，
      // 想看到 10~24px 的「墨点雁」，翼展必须 20~42m。
      scale: 13 + rng() * 18,
      tier: rng(),                        // 天气筛选用
    };
    g.scale.setScalar(b.scale);
    group.add(g);
    birds.push(b);
  }

  const tmpTarget = new THREE.Vector3();
  const tmpPrev = new THREE.Vector3();

  function update(t) {
    for (const b of birds) {
      if (!b.g.visible) continue;
      const a = t * b.speed + b.phase;
      const x = b.cx + Math.cos(a) * b.rx;
      const z = b.cz + Math.sin(a) * b.rz;
      const y = b.y + Math.sin(a * 2.3 + b.phase) * b.yAmp;

      b.g.position.set(x, y, z);

      // 朝向 = 轨迹切线（-z 为前）
      const dx = -Math.sin(a) * b.rx * Math.sign(b.speed);
      const dz = Math.cos(a) * b.rz * Math.sign(b.speed);
      tmpTarget.set(x + dx, y, z + dz);
      b.g.lookAt(tmpTarget);

      // 扇翅：内翼快、外翼略滞后，读起来才是「扑」
      const f = Math.sin(t * b.flap + b.phase);
      b.L.rotation.z = f * 0.62;
      b.R.rotation.z = -f * 0.62;
      b.L.rotation.x = 0.10 + f * 0.16;
      b.R.rotation.x = 0.10 + f * 0.16;
    }
  }

  /**
   * 天气 / 昼夜联动：cloudK 越大（阴雨）鸟越少，夜里只剩几只。
   * 用 tier 排序而不是随机开关 —— 每帧随机会让鸟闪烁。
   */
  function apply(s) {
    const cloudPenalty = Math.max(0, (s.cloudK - 1.0)) * 0.55;   // 阴雨
    const snowPenalty  = s.weather === 'snow' ? 0.45 : 0;
    const mistPenalty  = s.weather === 'mist' ? 0.30 : 0;
    const stormPenalty = s.weather === 'storm' ? 0.18 : 0;   // 雷雨鸟归巢
    const nightCut     = 1 - s.day * 0.85;
    const keep = Math.max(0.10,
      1 - cloudPenalty - snowPenalty - mistPenalty - stormPenalty - nightCut);
    const n = Math.round(birds.length * keep);
    for (let i = 0; i < birds.length; i++) {
      // 按 tier 固定优先级，保证同一时刻的鸟群稳定
      birds[i].g.visible = birds[i].tier < keep;
    }
    // 保底：至少留一只，空天会显得世界死了
    if (n === 0) birds[0].g.visible = true;
  }

  return { group, mats: [mat], apply, update };
}
