import { HQ } from './hq.js';
import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';
import { createFallParticles } from './particles.js';
import {
  Builder, M, createArchMaterial,
  buildPagoda, buildTerrace, buildShrine,
} from './arch.js';

/*
 * 悬浮山：恢复 shot13 构图里最不能被替代的一击 —— 「山不该立在地上」。
 *
 * 旧版读作「灯罩 / 鸡蛋」的原因：顶缘一条硬直线、侧面是旋转对称圆台。
 * 本版：顶部做破碎起伏、侧面加纵向沟壑、底尖偏斜拉长；
 * 并且每座都挂一条瀑布，自尖锥侧垂入云海（用户要求：每个悬浮山都要有瀑布）。
 */

function hash3(x, y, z) {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return h - Math.floor(h);
}
const sm = t => t * t * (3 - 2 * t);
function vn3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = sm(x - xi), yf = sm(y - yi), zf = sm(z - zi);
  let acc = 0;
  for (let dz = 0; dz < 2; dz++)
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const w = (dx ? xf : 1 - xf) * (dy ? yf : 1 - yf) * (dz ? zf : 1 - zf);
        acc += w * hash3(xi + dx, yi + dy, zi + dz);
      }
  return acc;
}
function fbm3d(x, y, z, oct = 3) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * (vn3(x * f, y * f, z * f) * 2 - 1); f *= 2.03; a *= 0.5; }
  return s;
}

const ROCK_VERT = /* glsl */`
varying vec3 vWorld;
varying vec3 vNormalW;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const ROCK_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uFogDensity;
uniform float uTime;        // 水丝下移用：瀑布刻在石上，但水必须是流的
// 飞瀑：直接刻在山体正面，随石头一起被遮挡，永远不会「浮」在半空
uniform vec3  uFallC;       // 浮山中心（世界坐标）
uniform float uFallAng;     // 瀑布所在的方位角
uniform float uFallTop;     // 水口高度
uniform float uFallBot;     // 散入雾中的高度
uniform float uFallW;       // 水带角宽（弧度）
varying vec3 vWorld;
varying vec3 vNormalW;

void main(){
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));
  ndl = clamp(ndl * 1.25, -1.0, 1.0);

  // 三档硬墨阶，悬浮山比主山更重一档（近景不该比远景淡）
  vec3 col = uInkMid;
  col = mix(uInkDeep, col, smoothstep(-0.34, -0.28, ndl));
  col = mix(col, mix(uInkMid, uPaper, 0.58), smoothstep(0.18, 0.24, ndl));

  // 竖向披麻皴
  float brush = fbm3(vec3(vWorld.x * 0.075, vWorld.y * 0.010, vWorld.z * 0.075), 3);
  col *= 0.74 + smoothstep(-0.32, 0.52, brush) * 0.52;

  // 底尖积墨：越靠下越浓，山才「坠」得住
  float foot = 1.0 - smoothstep(-40.0, 620.0, vWorld.y);
  col = mix(col, uInkDeep, foot * 0.22);

  // 霞染受光面
  col = mix(col, uSunColor,
            smoothstep(0.0, 0.9, ndl) *
            smoothstep(-0.2, 0.9, dot(N, normalize(uSunDir))) * uGlow * 0.20);

  // ---- 飞瀑 ----
  // 水必须长在石头上：悬空的水帘没有崖壁托底，怎么调都读成白纸片。
  // 这里按「绕轴的方位角」切一条竖带，下端随高度渐隐入雾。
  float ang = atan(vWorld.z - uFallC.z, vWorld.x - uFallC.x);
  float da  = abs(atan(sin(ang - uFallAng), cos(ang - uFallAng)));
  float yk  = (vWorld.y - uFallBot) / max(1.0, uFallTop - uFallBot);
  float on  = smoothstep(0.02, 0.55, yk) * step(0.0, yk) * step(yk, 1.02);
  float bodyW = uFallW * (0.86 + 0.14 * (1.0 - clamp(yk, 0.0, 1.0)));
  float band = 1.0 - smoothstep(bodyW * 0.52, bodyW, da);
  float hline = smoothstep(bodyW * 0.74, bodyW * 0.92, da)
              * (1.0 - smoothstep(bodyW * 0.92, bodyW * 1.12, da));
  // 水丝：几股断续，别做成一块灰板；
  // 纵向坐标减去 uTime → 水丝整体向下滚，静止的水帘读作白纸片
  float flowY = vWorld.y * 0.055 - uTime * 0.46;
  float thread = 0.72 + 0.28 * smoothstep(-0.3, 0.3,
                   fbm3(vec3(da * 26.0, flowY, 3.7), 2));
  col = mix(col, mix(uPaper, uInkMid, 0.20), band * on * thread * 0.92);
  // 高频水珠：让水带里有颗粒在跑（只提亮，不压墨，否则整条带会发灰）
  float drops = smoothstep(-0.06, 0.30,
                  fbm3(vec3(da * 74.0, flowY * 4.4, 9.1), 2));
  col = mix(col, mix(uPaper, uInkMid, 0.08), band * on * drops * 0.52);
  col = mix(col, uInkDeep, hline * on * 0.50);

  float d = length(vWorld - cameraPosition);
  float fog = 1.0 - exp(-pow(d * uFogDensity, 1.55));
  col = mix(col, uPaper, clamp(fog, 0.0, 0.62));
  gl_FragColor = vec4(col, 1.0);
}`;

export function createFloatingRock(radius, height, seed, fall) {
  // 18 段径向在 r=104 时每面 36m 宽，平面着色后读作「折纸石头」。
  // 48 段 → 13m，才接得住披麻皴。
  const geo = new THREE.CylinderGeometry(radius, radius, height, 48 * HQ.geomK, 26 * HQ.geomK, false);
  const pos = geo.getAttribute('position');

  for (let i = 0; i < pos.count; i++) {
    const x0 = pos.getX(i), y0 = pos.getY(i), z0 = pos.getZ(i);
    const t = (y0 + height / 2) / height;                 // 0 底 → 1 顶
    const theta = Math.atan2(z0, x0);

    let taper = 0.010 + 0.990 * Math.pow(sm(t), 0.55);
    // 顶部必须收成峰。平顶的悬浮体会被直接读成「蘑菇 / 悬空的饼」，
    // 收 42% 之后轮廓才是「倒悬的一座峰」。
    taper *= 1.0 - 0.42 * Math.pow(Math.max(0, (t - 0.72) / 0.28), 1.6);
    if (t > 0.85) {
      const u = (t - 0.85) / 0.15;
      // 只轻收：顶部要留出台面，全收就成了「鸡蛋」
      taper *= Math.sqrt(Math.max(0.05, 1.0 - u * u * 0.18));
    }

    const nBig = fbm3d(x0 * 0.020 + seed, y0 * 0.020, z0 * 0.020, 3);
    const nMid = fbm3d(x0 * 0.058 + seed * 2.0, y0 * 0.058, z0 * 0.058, 2);

    // 纵向沟壑：打破旋转对称，读作「峰」而不是「罐」
    const gully = 1
      + 0.13 * Math.sin(theta * 5 + seed * 1.7)
      + 0.07 * Math.sin(theta * 9 + seed * 3.3)
      + 0.05 * Math.sin(theta * 3 - seed);
    const k = taper * gully * (1.0 + nBig * 0.36 + nMid * 0.18);

    // 底尖不再统一朝 +x 偏 16m：三座浮山会一起歪向同一边（与山峰同款毛病）。
    // 倒悬峰的尖朝正下方，只留一点由 seed 派生、每座方向都不同的微小扰动。
    const tipW = Math.pow(1 - t, 2) * 6;
    pos.setX(i, x0 * k + tipW * Math.sin(seed * 2.7));
    pos.setZ(i, z0 * k + tipW * Math.cos(seed * 1.9));

    // 顶部破碎起伏 + 底部拉出垂坠
    const crown = t > 0.80 ? (t - 0.80) / 0.20 : 0;
    const drop = Math.pow(1 - t, 2) * (nBig * 30 + nMid * 12);
    pos.setY(i, y0 + drop + crown * (nBig * height * 0.11 + nMid * height * 0.05));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    vertexShader: ROCK_VERT,
    fragmentShader: ROCK_FRAG,
    uniforms: {
      uPaper:      { value: new THREE.Color('#F8F6EF') },
      uInkDeep:    { value: new THREE.Color('#24241F') },
      uInkMid:     { value: new THREE.Color('#5A584F') },
      uLightDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:     { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor:   { value: new THREE.Color('#E9CE96') },
      uGlow:       { value: 0 },
      uFogDensity: { value: 0.00016 },
      uTime:       { value: 0 },
      uFallC:      { value: new THREE.Vector3(fall?.cx ?? 0, fall?.cy ?? 0, fall?.cz ?? 0) },
      uFallAng:    { value: fall?.ang ?? 0 },
      uFallTop:    { value: fall?.top ?? 1 },
      uFallBot:    { value: fall?.bot ?? 0 },
      uFallW:      { value: fall?.w ?? 0.16 },
    },
    side: THREE.DoubleSide,
  });
  mat.userData.fogBase = 0.00016;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.layers.enable(1);
  mesh.userData.mat = mat;
  return mesh;
}

export const ISLANDS = [
  // 位置的关键不是「好看」，是「不被前面的峰挡住」。
  // 放在 z=-140 时，前排低峰的前表面在 z≈+390，整条瀑布被岩石吃掉，
  // 画面里只剩山脚露出的十几米 —— 诊断图里红条只有一小截就是这个原因。
  // 所以悬浮山必须站在前景层（z 越大越近），瀑布才有完整的落面。
  //
  // arch：每座山顶的建筑形态。三座必须不同 —— 三座同款亭子会立刻读成
  // 「复制粘贴」，反而破坏仙境的散点感。
  // 导出 ISLANDS：vista.js 要用同一份坐标生成建筑热点，不能各写一套。
  { x: -780, y: 700, z: 170, r: 108, h: 340, seed: 1.3, dx: 0, fw: 118, fallAng: 1.50, arch: 'pagoda' },
  { x:  820, y: 830, z: 240, r: 88,  h: 290, seed: 5.7, dx: 0, fw: 96,  fallAng: 1.58, arch: 'terrace' },
  // 中上那座原在 (330, 960)：正好落在大剑（主峰右次峰顶）的正上方，
  // 远景里剑会被它压成「浮山挂件」。右移 + 抬高让出剑位，
  // 同时把三座浮山的层次拉开（低 → 中 → 高），不再是同一条水平带。
  // r 52 → 68、h 175 → 205：原来石殿在 1900m 外只有约 20px，
  // 放大建筑没用（会更畸形），必须放大浮山本身（§18 遗留）。
  // x 再右推 20 抵消半径增大，左缘 440-68=372 仍远离剑位 x≈224。
  { x:  440, y: 1030, z: 30,  r: 68,  h: 205, seed: 9.1, dx: 0, fw: 68,  fallAng: 1.50, arch: 'shrine' },
];

/**
 * 三座悬浮山 + 三挂瀑布 + 三座形态各异的山顶建筑。
 * 返回 group / mats / fallMats 供 WorldState 驱动。
 */
export function createFloatingIslands(paper, inkDeep, inkMid) {
  const group = new THREE.Group();
  const mats = [];
  const fallMats = [];

  // 建筑与主峰点景共用同一套焦墨 + 留白材质：远景里两处的墨色必须是一支笔
  const archInk = createArchMaterial(paper, inkDeep, inkMid, 0.22, 0);
  const archPale = createArchMaterial(paper, inkDeep, inkMid, 0.22, 1);
  mats.push(archInk, archPale);
  const AB = new Builder();

  const DOWN = new THREE.Vector3(0, -1, 0);
  const rc = new THREE.Raycaster();

  /* 顶部 crown 起伏让「山顶高度」没有解析解：中心点可能正好落在凹处，
   * 按 I.y + h*0.36 放台子会陷进石头，建筑整个被岩壁挡住。
   * 从上方打 9 条射线取最高山脊作基准 —— 台子压在山脊上，不是插在凹坑里。 */
  const crownY = (rock, I) => {
    let best = -Infinity;
    for (let i = 0; i < 9; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i === 0 ? 0 : I.r * 0.28;
      rc.set(new THREE.Vector3(
        I.x + Math.cos(a) * rr, I.y + I.h, I.z + Math.sin(a) * rr), DOWN);
      const hit = rc.intersectObject(rock, false)[0];
      if (hit) best = Math.max(best, hit.point.y);
    }
    return best === -Infinity ? I.y + I.h * 0.5 : best;
  };

  ISLANDS.forEach((I, idx) => {
    const yTopFall = I.y + I.h * 0.36;
    const rock = createFloatingRock(I.r, I.h, I.seed, {
      cx: I.x, cy: I.y, cz: I.z,
      ang: I.fallAng ?? 1.46,   // 朝 +z（镜头方向），否则水刻在背面看不见
      top: yTopFall,
      bot: yTopFall - I.h * 1.10,
      w: 0.17,
    });
    rock.position.set(I.x, I.y, I.z);
    group.add(rock);
    rock.updateMatrixWorld(true);
    mats.push(rock.userData.mat);

    /* 台基：倒锥裙扎进顶石 + 一块八边台面把起伏压平。
     * 没有这块台，任何建筑都会「踩」在破碎的峰尖上，一半悬空一半埋进石头。 */
    const yTop = crownY(rock, I);
    const capR = I.r * 0.40;
    AB.add(new THREE.CylinderGeometry(capR, capR * 0.72, 56, 8 * HQ.geomK),
           M([I.x, yTop - 18, I.z]));
    AB.add(new THREE.CylinderGeometry(capR * 1.08, capR * 1.01, 9, 8 * HQ.geomK),
           M([I.x, yTop + 8, I.z]));

    // 建筑落点：台面顶
    const ground = yTop + 13;
    if (I.arch === 'pagoda') {
      buildPagoda(AB, [I.x, ground, I.z], 1.00, 3);       // 左大：三层八角楼阁
    } else if (I.arch === 'terrace') {
      buildTerrace(AB, [I.x, ground, I.z], 1.15);         // 右大：开放观景台
    } else {
      buildShrine(AB, [I.x, ground, I.z], 1.35);          // 中上小：石殿神龛（浮山放大后同步放大）
    }

    // 瀑布已经刻进 ROCK_FRAG（uFall*），不再有独立的布片网格 ——
    // 分离的水帘悬在空中必然读成「白纸片 / 白色支柱」。

    // 水沫粒子：沿崖口向外、向下坠落。半径从 r*0.86 收到 r*0.30，
    // 正好跟着浮山「上宽下尖」的轮廓走，粒子不会穿进石头里。
    const ang = I.fallAng ?? 1.46;
    const dir = new THREE.Vector3(Math.cos(ang + Math.PI / 2), 0, Math.sin(ang + Math.PI / 2));
    const rTop = I.r * 0.86, rBot = I.r * 0.30;
    const yBot = yTopFall - I.h * 0.74;
    const fp = createFallParticles({
      paper, inkDeep, inkMid,
      top: new THREE.Vector3(I.x + Math.cos(ang) * rTop, yTopFall - I.h * 0.02, I.z + Math.sin(ang) * rTop),
      bot: new THREE.Vector3(I.x + Math.cos(ang) * rBot, yBot, I.z + Math.sin(ang) * rBot),
      width: I.fw * 0.20, count: Math.round(300 * HQ.densityK), seed: 3.1 + idx * 7.3,
      speed: 0.34, size: 4.6, opacity: 0.62, dir,
    });
    group.add(fp.points);
    mats.push(fp.mat);          // 必须进 mats：vista.update 只驱动 mats 里的 uTime
  });

  // 建筑烘焙成两片：焦墨勾线件 + 留白件（屋面 / 台面）。共 2 个 draw call
  const archMesh = new THREE.Mesh(AB.geometry(false), archInk);
  archMesh.layers.enable(1);    // 参与法线通道 → 飞檐与栏杆有描边
  group.add(archMesh);

  const archPaleMesh = new THREE.Mesh(AB.geometry(true), archPale);
  archPaleMesh.layers.enable(1);
  group.add(archPaleMesh);

  return {
    group, mats, fallMats,
    triangles: ISLANDS.length * 48 * 26 * 2 + AB.triangles,
  };
}
