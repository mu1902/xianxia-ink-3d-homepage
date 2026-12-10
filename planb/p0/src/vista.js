import { HQ } from './hq.js';
import * as THREE from 'three';
import { createMountain } from './mountains.js';
import {
  createCloudSea, createFarMountains, createSkyGlow, createSunDisc,
} from './atmosphere.js';
import { createFloatingIslands, ISLANDS } from './floating.js';
import { createSummit } from './summit.js';
import { createDetails } from './details.js';
import { createBirds } from './birds.js';
import { createRain } from './rain.js';
import { createSnow } from './snow.js';
import { createCloudlets } from './cloudlets.js';
import { createTreeAura } from './aura.js';
import { createSeasonFX } from './seasonfx.js';
import { createSigils, createHoverFX } from './sigil.js';
import { createStairGate } from './stairgate.js';

/*
 * 仙境远景总装：p0 与 p1 共用同一个 group，杜绝两边画面再次分叉。
 *
 * 层次（由远及近，恢复 shot13 的群峰纵深）：
 *   天空霞光 → 日/月盘 → 2.5D 远山剪影 → 淡墨远峰丛 → 云海
 *   → 主群峰（高耸主峰 + 顶湖神树） → 悬浮山 → 近景点景
 *   → 飞鸟 → 浮云 → 雨丝 / 雪（贴镜头，按天气）
 *
 * 关键：远峰靠「墨阶调淡」分层，不是靠雾。雾一浓，画面就脏。
 */

/** 可点击热点：屏幕投影距离判定，比 Raycaster 宽容（远景建筑只有十几像素）。 */
function collectHotspots(near, details) {
  const H = [];
  const b = near.basin;
  H.push({
    id: 'lake', name: '天 湖 · 神 树',
    desc: '主峰顶的留白之湖，湖心神树是全画唯一朱砂。'
        + '从豁然台仰视只见崖与水舌，可择「在此处俯览」近看。',
    pos: new THREE.Vector3(b.x, b.y + 60, b.z + b.r * 0.40),
    action: 'summit',
  });
  for (const L of details.landmarks || []) H.push(L);
  for (const I of ISLANDS) {
    // 三层楼阁改成「藏经阁」：三座浮山里它最像藏书处，
    // 也正好把「我的文章」这条功能安在一个有说服力的建筑上。
    const isLib = I.arch === 'pagoda';
    const label = isLib ? '藏 经 阁'
                : I.arch === 'terrace' ? '开 放 观 景 台' : '石 殿 神 龛';
    const desc = isLib
      ? '左悬浮山巅的八角楼阁。阁中藏卷，录山主历年文稿，可入内展卷。'
      : I.arch === 'terrace'
        ? '右悬浮山巅的开放式平台，栏杆、牌坊与断桥皆朝云外。'
        : '中上小浮山的石殿神龛，白墙黑檐，是三座里最高的一处。';
    H.push({
      id: 'isle-' + I.arch, name: label, desc,
      pos: new THREE.Vector3(I.x, I.y + I.h * 0.36 + 42, I.z),
      action: isLib ? 'articles' : 'about',
    });
  }
  return H;
}

export function createVista(camera, opts = {}) {
  const group = new THREE.Group();
  const paper   = opts.paper   ?? new THREE.Color('#F8F6EF');
  const inkDeep = opts.inkDeep ?? new THREE.Color('#24241F');
  const inkMid  = opts.inkMid  ?? new THREE.Color('#5A584F');
  const mats = [];
  const fallMats = [];

  /* 1. 天空霞光 + 日 / 月盘 */
  const sky = createSkyGlow();
  group.add(sky);
  mats.push(sky.material);
  const disc = createSunDisc();
  group.add(disc);
  mats.push(disc.material);

  /* 1b. 天穹法阵 + 环山符箓改在 §7 之后创建：
   * 法阵现在是世界空间水平圆盘，锚点必须用 summit.crown（花瓣实例实测冠心），
   * 所以得等主峰总装完成才能定位。见 §7b。 */

  /* 2. 2.5D 远山剪影 */
  const farColors = [
    new THREE.Color('#D8D5C9'),
    new THREE.Color('#BCB9AC'),
    new THREE.Color('#9A978F'),
  ];
  const farMountains = createFarMountains(paper, farColors);
  group.add(farMountains);
  mats.push(farMountains.material);
  farMountains.material.userData.isFar = true;

  /* 3. 远峰丛：独立实例，整体墨色向纸色混，形成第三层 */
  const far = createMountain({
    height: 760,
    baseR: 168,
    rings: Math.round(40 * HQ.ringsK),
    fogDensity: 0.00052,
    heightFog: 0.26,
    peaks: [
      { x: 0.00,  z: 0.00,  h: 1.00, r: 1.00, seed: 31, levels: 14 * HQ.geomK },
      { x: 2.95,  z: 0.65,  h: 0.72, r: 0.70, seed: 32, levels: 12 * HQ.geomK },
      { x: -3.23, z: -0.76, h: 0.84, r: 0.80, seed: 33, levels: 12 * HQ.geomK },
      { x: 5.22,  z: -0.48, h: 0.54, r: 0.62, seed: 34, levels: 10 * HQ.geomK },
      { x: -5.42, z: 0.38,  h: 0.46, r: 0.58, seed: 35, levels: 10 * HQ.geomK },
    ],
  });
  far.mesh.position.set(0, 90, -1180);
  far.mat.userData.inkMix = 0.74;
  group.add(far.mesh);
  mats.push(far.mat);

  /* 4. 主群峰：高耸主峰 + 8 座从峰 */
  const near = createMountain();
  group.add(near.mesh);
  mats.push(near.mat);

  /* 5. 云海 */
  const cloudSea = createCloudSea(paper, inkMid);
  group.add(cloudSea);
  for (const m of cloudSea.userData.mats) mats.push(m);

  /* 6. 悬浮山 ×3，每座一挂瀑布 + 一座形态各异的建筑 */
  const islands = createFloatingIslands(paper, inkDeep, inkMid);
  group.add(islands.group);
  for (const m of islands.mats) mats.push(m);
  fallMats.push(...islands.fallMats);

  /* 7. 主峰顶：天湖 / 神树 / 豁口长瀑 */
  const summit = createSummit(paper, inkDeep, inkMid, near.basin);
  group.add(summit.group);
  for (const m of summit.mats) mats.push(m);
  fallMats.push(...summit.fallMats);

  /* 7a. 天穹法阵 + 环山符箓（§25：法阵改为世界空间水平圆盘）。
   * 锚点用 summit.crown —— 与神光 / 四季粒子同一个实测冠心，
   * 树缩放或补枝后法阵不会漂到别处。法阵水平悬在冠心正上方，
   * 随相机俯仰 / 升降自然改变透视，山体与云层按深度遮挡它。 */
  // §36 法阵尺寸用 fxR（放大前冠幅），位置仍锚在实时 crown —— 树左移了法阵跟着走，
  // 但不因树冠放大而跟着撑大（§26/§33 的尺寸是精调过的）。
  const sigils = createSigils({
    camera, paper, inkMid,
    crown: summit.crown, crownR: summit.fxR,
  });
  group.add(sigils.group);
  for (const m of sigils.mats) mats.push(m);

  /* 7b. 神树神性 + 四季特效。
   * 锚点用 summit.crown（花瓣实例实测冠心），不是 p2 + 常数：
   * 树缩放 / 补枝改动后，光与粒子都不会漂到树干上。
   * 两者的 uPaper / uInkMid 进 mats，随天气与昼夜一起改色。 */
  // §36 同上：神光背轮 / 星芒尺寸沿用放大前冠幅，避免 rays 759→938 把
  // 「尖细短芒」又拉长成大片放射；位置 crown 仍是实时值，随树左移。
  const auraOpts = {
    paper, inkDeep, inkMid, camera,
    crown: summit.crown, crownR: summit.fxR, lakeY: near.basin.y,
  };
  const aura = createTreeAura(auraOpts);
  group.add(aura.group);
  for (const m of aura.mats) mats.push(m);

  const seasonfx = createSeasonFX({
    paper, inkDeep, inkMid,
    crown: summit.crown, crownR: summit.crownR,
  });
  group.add(seasonfx.points);
  mats.push(seasonfx.mat);

  /* 8. 点景：松 / 亭 / 瀑 / 栈道 / 悬剑 + 剑气 */
  near.mesh.updateMatrixWorld(true);
  const details = createDetails(paper, inkDeep, inkMid, near.mesh, { skipTopPine: true });
  group.add(details.group);
  for (const m of details.mats) mats.push(m);
  fallMats.push(details.waterfallMat);

  /* 9. 飞鸟：随机航线 + 扇翅，数量随天气与昼夜增减 */
  const birds = createBirds({ paper, inkDeep, inkMid });
  group.add(birds.group);
  for (const m of birds.mats) mats.push(m);

  /* 9b. 浮云：与飞鸟同层的独立云头，随天气增减、缓慢横移。
         createVista 的 camera 传进去，云片每帧正对相机（billboard）。 */
  const cloudlets = createCloudlets({ paper, inkMid, camera, count: Math.round(22 * HQ.densityK) });
  group.add(cloudlets.group);
  for (const m of cloudlets.mats) mats.push(m);

  /* 10. 雨丝：只在雨天 / 雷雨出现，雨幕以相机为中心（升空 / 登顶都在雨里） */
  const rain = createRain({ paper, inkMid, count: Math.round(3000 * HQ.densityK) });
  group.add(rain.lines);
  mats.push(rain.mat);

  /* 11. 飘雪：雪天专用。天气列表里有「雪」就必须真下雪，
         否则切过去只是云变少 —— 那是最容易被当成 bug 的「静默失效」。 */
  const snow = createSnow({ paper, inkMid, count: Math.round(9000 * HQ.densityK) });
  group.add(snow.points);
  mats.push(snow.mat);

  /* §37 云上天梯 · 山门牌坊（新模块）。
   * 定位在 open 落点前方 z≈985~1300，是「进入主场景后」的近景门户：
   * 腾空长阶由脚下向主峰收敛，尽头云台立三开间牌坊，中央门洞把
   * 神树主峰框进来。它只在 open 阶段可见 —— 竹林三阶段渲染 grove.scene，
   * 且 vista.group.visible 被置 false，不会穿帮。
   * 材质全部带 uPaper/uInkDeep/uInkMid/uGlow/uNight/uTime，直接进 mats，
   * 由下面的 apply(s) / update(t) 统一驱动昼夜改色、天气与符文呼吸闪烁，
   * 不需要单独的 apply / update 出口。 */
  const stairgate = createStairGate({ paper, inkDeep, inkMid });
  group.add(stairgate.group);
  for (const m of stairgate.mats) mats.push(m);

  const hotspots = collectHotspots(near, details);

  /* 7c. 建筑悬浮提示：脉动金环 + 三个功能建筑的常驻微光点。
   * 只在鼠标悬浮时由 p1 的 setHover(h) 驱动，室内 / 面板打开时清空。 */
  const hoverFX = createHoverFX({ camera, hotspots });
  group.add(hoverFX.group);
  for (const m of hoverFX.mats) mats.push(m);

  /* ---------- WorldState 驱动 ---------- */
  function apply(s) {
    paper.copy(s.paper);
    inkDeep.copy(s.inkDeep);
    inkMid.copy(s.inkMid);

    for (const m of mats) {
      const u = m.uniforms;
      if (!u) continue;
      const mix = m.userData.inkMix || 0;
      if (u.uPaper)    u.uPaper.value.copy(s.paper);
      if (u.uInkDeep)  u.uInkDeep.value.copy(s.inkDeep).lerp(s.paper, mix);
      if (u.uInkMid)   u.uInkMid.value.copy(s.inkMid).lerp(s.paper, mix * 0.90);
      if (u.uLightDir) u.uLightDir.value.copy(s.lightDir);
      if (u.uSunDir)   u.uSunDir.value.copy(s.sunDir);
      if (u.uSunColor) u.uSunColor.value.copy(s.sunColor);
      if (u.uGlow)     u.uGlow.value = s.glow;
      // 通用昼夜通道：剑气等没有自己 apply 的材质靠它换色
      // （sigils / aura 随后会用自己的 apply 覆盖成更细的值）
      if (u.uNight)    u.uNight.value = s.moonK ?? 0;
      if (u.uSparkle)  u.uSparkle.value = s.sparkle;   // 天湖波光（summit.js 的湖面材质）
      if (u.uCloudK)   u.uCloudK.value = s.cloudK;
      if (u.uFogDensity && m.userData.fogBase !== undefined)
        u.uFogDensity.value = m.userData.fogBase * s.fogK;
      if (u.uHeightFog && m.userData.heightFogBase !== undefined)
        u.uHeightFog.value = m.userData.heightFogBase * s.fogK;
      if (u.uOpacity && m.userData.opacityBase !== undefined)
        // 云层厚度也跟着天气走：阴雨更实、晴雪更透
        u.uOpacity.value = Math.min(1,
          m.userData.opacityBase * (0.60 + 0.40 * Math.min(1.75, s.cloudK)));
      if (m.userData.isFar) {
        u.uFar0.value.copy(s.farColors[0]);
        u.uFar1.value.copy(s.farColors[1]);
        u.uFar2.value.copy(s.farColors[2]);
      }
    }

    // 月华：夜里把天空散射半径放宽（不是简单把日晕调亮）
    sky.material.uniforms.uMoon.value = s.moonK;

    // 天空霞光：太阳屏幕位置由相机投影得出，随视角移动
    camera.updateMatrixWorld();
    const ndc = s.disc.pos.clone().project(camera);
    sky.material.uniforms.uSunPos.value.set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5);
    sky.material.uniforms.uGlowColor.value.copy(s.disc.glow);

    // 日 / 月盘：始终面向相机
    disc.position.copy(s.disc.pos);
    disc.scale.setScalar(s.disc.size * 15.0);
    disc.quaternion.copy(camera.quaternion);
    const du = disc.material.uniforms;
    du.uDiscColor.value.copy(s.disc.color);
    du.uGlowColor.value.copy(s.disc.glow);
    du.uIsSun.value = s.disc.isSun ? 1 : 0;
    du.uAlpha.value = s.disc.alpha ?? 1;
    disc.visible = (s.disc.alpha ?? 1) > 0.005;

    birds.apply(s);
    cloudlets.apply(s);
    rain.apply(s);
    snow.apply(s);
    sigils.apply(s);                // 法阵 / 符箓随昼夜与天气调色
    hoverFX.apply(s);               // 悬浮环与微光点同昼夜
    // 季节：只换神树的花色 / 花量 / 枝色，几何一株不动
    summit.setSeason(s);
    // 神光随昼夜 / 天气 / 季节调色；四季粒子按 season 换形状与方向
    aura.apply(s);
    seasonfx.apply(s);
  }

  function update(t) {
    for (const m of mats) if (m.uniforms && m.uniforms.uTime) m.uniforms.uTime.value = t;
    disc.quaternion.copy(camera.quaternion);
    birds.update(t);
    cloudlets.update(t);
    sigils.update(t, camera);     // 符箓漂浮 + billboard；法阵是世界物件，不跟着相机转
    hoverFX.update(t, camera);    // 悬浮环淡入淡出 + 旋转脉动（由 uTime 驱动）
    aura.update(t, camera);       // 背光霭正对镜头；灵光尘由 uTime 自动推进
    // 悬空巨剑：浮动 + 微摆（静态网格做不到，必须是独立 Group）
    if (details.sword) {
      details.sword.update(t);
      // 剑气光环朝向相机：它是与剑平级的独立 Mesh，不跟着剑的偏航歪
      if (details.sword.halo) details.sword.halo.quaternion.copy(camera.quaternion);
    }
  }

  return {
    group,
    mountain: near.mesh,
    basin: near.basin,
    mats,
    fallMats,
    details,
    birds,
    cloudlets,
    rain,
    snow,
    aura,
    seasonfx,
    sigils,
    hoverFX,
    summit,
    disc,
    hotspots,
    apply,
    update,
    setHover(h) { hoverFX.setHover(h); },
    setDetailsVisible(v) { details.group.visible = v; },
    triangles: near.triangles + far.triangles + islands.triangles
             + summit.triangles + details.triangles,
  };
}
