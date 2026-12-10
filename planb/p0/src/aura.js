import { HQ } from './hq.js';
import * as THREE from 'three';

/*
 * 神树「神性」：与悬剑「剑气」刻意相反的一套光语言。
 *
 *   剑气（details.js）= 单环 / 锐利 / 明确半径 / 呼吸 0.75Hz / 纸白无色 / 器物 / 静态
 *   神光（本文件）   = 多层弥散 / 无硬边 / 极慢脉动 0.18Hz / 昼金夜青 / 生命 / 向上飘升
 *
 * 所以这里刻意不画「环」：环一出现就和剑撞了。改用
 *   ① 背光霭：宽高斯（core + wide），只做「树后透光」
 *   ② 外圈光晕（§28）：独立层、底部省略、只留冠外环带；尺寸 ≈500（法阵 1082 之内），
 *      双层反向旋转光束 + 向外流动的脉冲涟漪 + 逐束呼吸 —— 是「活的淡晕」不是静止齿圈
 *   ③ 灵光尘：从天湖沿树身向上飘、明灭的 GPU 粒子 —— 剑完全没有粒子，这是最硬的区分
 *   ④ 昼暖金 / 夜月白冷青，随季节花色微染；雨天压淡，夜里提亮
 *
 * 两个都不进 layer 1（描边会把柔光勾成铁圈），depthTest=false 覆在画面上。
 * 但 renderOrder 低于花团，光霭不会把朱砂花洗掉。
 */

const HALO_VERT = /* glsl */`
  varying vec2 vUv;
  void main(){
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const HALO_FRAG = /* glsl */`
  uniform vec3  uPaper;
  uniform vec3  uWarm;      // 昼：暖金（掺一点季节花色）
  uniform vec3  uCool;      // 夜：月白冷青
  uniform float uTime;
  uniform float uNight;
  uniform float uAlphaK;
  varying vec2 vUv;

  void main(){
    vec2 q = (vUv - 0.5) * 2.0;
    float r = length(q);
    if (r > 1.0) discard;

    // 极慢脉动：不是「呼吸」（那是剑），是光霭在缓慢胀缩
    float pulse = 0.5 + 0.5 * sin(uTime * 0.18);
    /* §25 用户反馈「神树有发光吗？好像不明显」。
     * 旧值 core 0.34 / wide 0.22 / rays 0.30，乘完 alphaK 与 clamp(0.58)
     * 之后峰值只有 0.3 上下 —— 在纸白底上就是一层几乎看不见的水汽。
     * 现在把三层都抬起来，并把脉动幅度做大：不发光时也「有光」，
     * 发光时能明显看到光晕胀一下。 */
    // 0.56 那版把树冠朱砂整片盖成金色 —— 光要「从树后透出来」，
    // 不能「盖在树上」。收一档，让花与枝仍在光前。
    float core = exp(-r * r * 4.6) * (0.44 + 0.18 * pulse);
    float wide = exp(-r * r * 1.55) * 0.30;

    // §26：放射光芒已拆到独立的 RAYS 层（见 RAYS_FRAG），这里只留「背光霭」本体。
    // 拆层原因：霭直径仅 ~470 世界单位（主画面约 70px），36 道细光束挤在 20px 内
    // 会被 Kuwahara 全抹平 —— 参数生效、画面无感，和雨丝是同一类缺陷。
    float a = (core + wide) * uAlphaK;
    vec3 col = mix(uWarm, uCool, uNight);
    // 心里留白、外圈压金：白纸已是最亮，只能靠核心往纸色收制造落差
    float hot = exp(-r * r * 7.5);
    col = mix(col, uPaper, 0.10 + 0.34 * hot);
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.76));
  }`;

/* §30 外圈星芒：用户「光芒太粗了，能不能做出尖细的效果」。
 * 上一版「粗」有两个元凶，这次一起拿掉：
 *   ① 低幂宽瓣 pow(cos, 2.4/3.2) —— 每束是钝头的云团 / 花瓣，不是光；
 *   ② 中环带大 bloom 弥散柔晕 —— 把整圈糊成一片棕雾，边界全无。
 * 改成**按角度量化的细锥尖刺**：
 *   · f = fract(ang/TAU*N + phase)-0.5 定位束轴，N 为整数 → ang 跨 ±π 无接缝；
 *   · 角宽 w 随半径从 0.30 收到 0.035 —— 内宽外尖的楔形，外端再 smoothstep
 *     渐隐成尖，这才是参考图那种「细长锐利」而非等宽条纹；
 *   · 每束长度由低频整数倍角函数连续给出（不用离散 hash，否则缓慢旋转时
 *     逐束属性会跳变闪烁），长短交错却始终平滑；
 *   · 主 18 道顺转 + 次 10 道反转（更短更细）叠出干涉流光，涟漪 / 星点 /
 *     逐束呼吸 / 0.35Hz 明灭全部保留；
 *   · 光束从树冠外沿 r=0.22 起（树冠半径/层半径 ≈ 94.2/380 = 0.248），
 *     中心留给树冠；层放大到 ≈760（§29 是 667）承担「范围再扩大」，
 *     但最长刺 0.80*380 ≈ 304 世界单位仍远小于法阵半径 541。
 * 底部省略 / 正上方压淡不变；颜色仍是「亮纸用墨」的赭金，靠形状与高 alpha
 * 读出锐利，不靠把金调亮（白纸上调亮等于消失）。 */
const RAYS_FRAG = /* glsl */`
  uniform vec3  uPaper, uWarm, uCool;
  uniform float uTime, uNight, uAlphaK;
  varying vec2 vUv;

  /* 一层细锥星芒：lk 缩放长度，freq 决定长短交错的低频角周期（整数，跨 ±π 连续）。
   * §30 二次校准：首版远景实拍仍读作「淡棕细线」而非参考图的密集亮楔 ——
   * 内端角宽 0.20 只占束间距 20%，被 Kuwahara 一抹就成铅笔线。
   * 加宽内端到 0.30、外端收到 0.035，楔形才读得出；内端起点 0.25→0.22，
   * 让光束从树冠外沿就冒出来；靠树冠再补一道更窄更实的亮芯。 */
  float spikes(float ang, float r, float N, float phase, float t, float lk, float freq){
    float a = ang / 6.2831853 * N + phase;
    float f = fract(a) - 0.5;                       // 0 = 束轴，±0.5 = 束界
    float len = mix(0.50, 0.80, 0.5 + 0.5 * sin(ang * freq + 1.7)) * lk;
    float k  = clamp((r - 0.22) / max(len - 0.22, 1e-3), 0.0, 1.0);
    float w  = mix(0.30, 0.035, k);                 // 内宽外尖的楔形
    float cone = pow(clamp(1.0 - abs(f) / w, 0.0, 1.0), 1.30);
    float wedge = pow(clamp(1.0 - abs(f) / (w * 0.62), 0.0, 1.0), 1.6)
                * (1.0 - smoothstep(0.28, 0.60, r));   // 内浓外淡的亮芯
    float body = smoothstep(0.22, 0.29, r) * (1.0 - smoothstep(len * 0.62, len, r));
    float breathe = 0.74 + 0.26 * sin(t * 0.55 + ang * (freq + 2.0));
    float ripple  = pow(0.5 + 0.5 * sin(r * 26.0 - t * 1.05 + ang * freq), 3.0);
    return (cone + wedge * 0.34) * body * breathe * (0.80 + 0.30 * ripple);
  }

  void main(){
    vec2 q = (vUv - 0.5) * 2.0;
    float r = length(q);
    if (r > 1.0) discard;
    float ang = atan(q.y, q.x);

    // §30 二次校准：20/12 道在 200px 盘上间距太密，减到 18/10 让每束更宽更实
    float s1 = spikes(ang, r, 18.0,  uTime * 0.030,        uTime,       1.00, 9.0);
    float s2 = spikes(ang, r, 10.0, -uTime * 0.021 + 0.41, uTime + 1.7, 0.72, 6.0);
    float beam = s1 * 0.86 + s2 * 0.46;

    // 沿半径向外推的脉冲涟漪 × 尖刺中轴 = 游走星点
    float wave  = pow(0.5 + 0.5 * sin(r * 20.0 - uTime * 1.05), 6.0);
    float spark = wave * pow(max(s1, s2), 2.0);

    // 只留小核心辉光，不做中环带大柔晕 —— 那层正是上一版「粗」的元凶
    float glow = exp(-r * r * 11.0) * (1.0 - smoothstep(0.08, 0.30, r));

    float upper   = smoothstep(-0.92, -0.30, q.y / max(r, 1e-4));
    float topFade = 1.0 - 0.22 * smoothstep(0.42, 0.95, q.y / max(r, 1e-4));
    float pulse   = 0.84 + 0.16 * sin(uTime * 0.35);
    float dayBoost = 1.0 - uNight;

    float a = (beam * (1.10 + 0.14 * dayBoost) + glow * 0.24 + spark * 0.36)
              * upper * topFade * uAlphaK * pulse;

    vec3 goldDay   = vec3(0.32, 0.20, 0.08);   // §30 再压深：细线也要实
    vec3 goldNight = vec3(0.98, 0.93, 0.80);   // 夜里按「暗纸用白」保持近白
    vec3 col = mix(goldDay, goldNight, uNight);
    col = mix(col, mix(uWarm, uCool, uNight), 0.08);  // 少混亮金，否则白纸上又被冲淡
    col = mix(col, uPaper, 0.01);
    col = mix(col, uPaper, spark * 0.14);       // 星点提亮，读出流动
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.96));
  }`;

const DUST_VERT = /* glsl */`
  attribute float aSeed;
  attribute float aSize;

  uniform float uTime;
  uniform float uSpeed;
  uniform float uY0;        // 起点：湖面附近
  uniform float uY1;        // 终点：冠顶之上
  uniform float uSpread;
  uniform float uDrift;
  uniform vec3  uCrown;
  uniform float uSizeK;

  varying float vFade;
  varying float vSeed;

  void main(){
    float sp = 0.60 + 0.80 * fract(aSeed * 5.73);
    float p  = fract(aSeed + uTime * uSpeed * sp);

    // 与雪 / 雨同一个坑：三个维度必须由不同哈希派生，
    // 否则点全落在模运算的规则直线上，变成一排排虚线。
    float h1 = fract(sin(aSeed * 127.1) * 43758.5453);
    float h2 = fract(sin(aSeed * 311.7) * 43758.5453);

    vec3 pos = vec3(
      uCrown.x + (h1 - 0.5) * uSpread
               + sin(p * 6.28318 * 1.35 + aSeed * 37.0) * uDrift,
      mix(uY0, uY1, p),                       // 向上飘升（与落花 / 落雪反向）
      uCrown.z + (h2 - 0.5) * uSpread * 0.82
               + cos(p * 6.28318 * 1.10 + aSeed * 19.0) * uDrift * 0.8);

    vec4 mv = viewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // 下限定 4px：更小的孤立亮点会被 Kuwahara 拉成方向性条纹
    gl_PointSize = clamp(aSize * uSizeK / max(1.0, -mv.z), 4.0, 14.0);

    vFade = smoothstep(0.0, 0.14, p) * (1.0 - smoothstep(0.80, 1.0, p));
    vSeed = aSeed;
  }`;

const DUST_FRAG = /* glsl */`
  uniform vec3  uPaper;
  uniform vec3  uWarm;
  uniform vec3  uCool;
  uniform float uTime;
  uniform float uNight;
  uniform float uAlphaK;

  varying float vFade;
  varying float vSeed;

  void main(){
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;

    float glow = exp(-d * d * 3.2);
    // 闪烁下限从 0.48 抬到 0.66：旧版一半时间粒子接近不可见，
    // 整条「灵光上升」的动势就断了。
    float twinkle = 0.66 + 0.34 * sin(uTime * 1.6 + vSeed * 63.0);
    vec3 col = mix(uWarm, uCool, uNight);
    col = mix(col, uPaper, 0.08);
    float a = glow * vFade * twinkle * uAlphaK;
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.96));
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

const WARM = new THREE.Color('#E8CE96');   // 暖金（与低角度日色同族）
const COOL = new THREE.Color('#CDDDE4');   // 月白冷青

/**
 * @param {object} o paper / inkMid / crown(Vector3) / crownR / lakeY / count
 * @returns { group, mats, apply(s), update(t, camera) }
 */
export function createTreeAura(o = {}) {
  const crown = o.crown || new THREE.Vector3();
  const crownR = o.crownR || 50;
  const lakeY = o.lakeY ?? (crown.y - 130);
  const paper = o.paper || new THREE.Color('#F8F6EF');
  const inkMid = o.inkMid || new THREE.Color('#5A584F');

  const group = new THREE.Group();

  /* ① 背光霭 */
  const haloMat = new THREE.ShaderMaterial({
    vertexShader: HALO_VERT,
    fragmentShader: HALO_FRAG,
    uniforms: {
      uPaper:  { value: paper },
      uWarm:   { value: WARM.clone() },
      uCool:   { value: COOL.clone() },
      uTime:   { value: 0 },
      uNight:  { value: 0 },
      uAlphaK: { value: 0.5 },
    },
    transparent: true, depthWrite: false, depthTest: false,
    side: THREE.DoubleSide,
  });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), haloMat);
  halo.scale.setScalar(crownR * 4.0 + 96);
  halo.position.copy(crown);
  halo.renderOrder = 1;          // 低于花团(2/3)与剑气(4)：光不洗花、不抢剑
  halo.layers.disable(1);
  group.add(halo);

  /* ② 外圈光晕（§28）：§27 的 333 再放大 50% → ≈500，仍远小于法阵 1082 */
  const raysMat = new THREE.ShaderMaterial({
    vertexShader: HALO_VERT,
    fragmentShader: RAYS_FRAG,
    uniforms: {
      uPaper:  { value: paper },
      uWarm:   { value: WARM.clone() },
      uCool:   { value: COOL.clone() },
      uTime:   { value: 0 },
      uNight:  { value: 0 },
      uAlphaK: { value: 0.98 },
    },
    /* §37：近景加了「云上天梯 / 三开间牌坊」后，星芒层原本 depthTest:false
       会无视深度盖在额枋与匾额上，露出几道黑色尖刺，还把门洞里透出的
       神树割成一张「贴画」。改为尊重深度：牌坊、台阶自然遮住不属于它们的
       光芒，而门洞内没有遮挡，放射光仍完整透出 —— 框景才成立。
       背光霭（halo）仍保持 false，它极淡、无硬边，盖住也不会出现形状。 */
    transparent: true, depthWrite: false, depthTest: true,
    side: THREE.DoubleSide,
  });
  const rays = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), raysMat);
  // §30 ≈760：§29 的 667 再扩 14%（用户「特效范围再扩大一些」）。
  // 盘半径 380：树冠外沿落在 r=0.248，光束从 0.25 起、最长刺 0.80 → 304，
  // 仍远小于法阵半径 541；尖刺在屏幕上才有足够像素宽度不被 Kuwahara 抹平。
  rays.scale.setScalar(crownR * 6.3 + 166);
  rays.position.copy(crown);
  rays.renderOrder = 1;                       // 与霭同层，都在花团之前画（光从树后透出）
  rays.layers.disable(1);
  group.add(rays);

  /* ③ 向上飘升的灵光尘 */
  const count = Math.max(80, o.count ?? Math.round(340 * HQ.densityK));
  const rng = rngFrom(o.seed ?? 20261126);
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  const size = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seed[i] = rng();
    size[i] = 1.8 + rng() * 3.0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

  const dustMat = new THREE.ShaderMaterial({
    vertexShader: DUST_VERT,
    fragmentShader: DUST_FRAG,
    uniforms: {
      uPaper:  { value: paper },
      uWarm:   { value: WARM.clone() },
      uCool:   { value: COOL.clone() },
      uTime:   { value: 0 },
      uNight:  { value: 0 },
      uAlphaK: { value: 0.6 },
      uSpeed:  { value: 0.042 },
      uY0:     { value: lakeY - 20 },
      // §28：旧 uY1 = crown.y + 2.2*crownR（≈+207）远超冠顶（≈+85），
      // 是「神树特效超过树冠」的主因。收到冠心上方 0.35 冠半径，灵光只升到冠内。
      uY1:     { value: crown.y + crownR * 0.35 },
      // §30 与季节粒子同步略放宽，让「神树动效」整体铺到冠沿（y 不动，不越冠）
      uSpread: { value: crownR * 1.9 + 40 },
      uDrift:  { value: 16 },
      uCrown:  { value: crown.clone() },
      uSizeK:  { value: 3200 },     // 2600 时主峰机位约 6px；抬到 3200 才读作「光尘」
    },
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.NormalBlending,
  });
  const dust = new THREE.Points(geo, dustMat);
  dust.frustumCulled = false;
  dust.renderOrder = 2;
  dust.layers.disable(1);
  group.add(dust);

  const mats = [haloMat, raysMat, dustMat];   // 三份都注册，uTime 由 vista.update 统一推进

  return {
    group, halo, rays, dust, mats,
    apply(s) {
      const night = s.moonK ?? 0;
      const wet = (s.weather === 'rain' || s.weather === 'storm') ? 0.60 : 1;
      // 季节花色微染暖金：春偏粉、秋偏赭，神光与当季树冠同调。
      // 冬的神光必须「昼暗夜亮」——这是水墨的通用规律：亮纸用墨、暗纸用白。
      //   · 冬昼纸色 #F8F6EF，若用 #DCE8EE 近白 → 等于白点在白纸上，光消失
      //   · 冬夜纸色 #A7B8C4，若用灰金 #A7A08B → 同亮度，光也消失
      // 所以按 night 在「冷灰青 → 近白」之间插值，两端都有对比。
      const warmLerp = s.season === 'summer' ? 0.10 : 0.20;
      const winterWarm = new THREE.Color('#B4C9D6').lerp(
        new THREE.Color('#F4FAFC'), night);
      const winterCool = new THREE.Color('#A8C0CE').lerp(
        new THREE.Color('#F8FCFE'), night);
      const warm = s.season === 'winter'
        ? winterWarm
        : WARM.clone().lerp(s.seasonCfg?.petalColor || WARM, warmLerp);
      const cool = s.season === 'winter' ? winterCool : COOL;
      haloMat.uniforms.uWarm.value.copy(warm);
      raysMat.uniforms.uWarm.value.copy(warm);
      dustMat.uniforms.uWarm.value.copy(warm);
      haloMat.uniforms.uCool.value.copy(cool);
      raysMat.uniforms.uCool.value.copy(cool);
      dustMat.uniforms.uCool.value.copy(cool);
      // 白天压淡（避免洗白山体），夜里提亮（月华里神光才显）。
      // §25：旧基线 0.66 在白纸上几乎看不见（用户：「神树有发光吗」），
      // 抬到 1.02；夜间再加 0.42，让月下的暖金光团真正立起来。
      haloMat.uniforms.uNight.value = night;
      raysMat.uniforms.uNight.value = night;
      dustMat.uniforms.uNight.value = night;
      haloMat.uniforms.uAlphaK.value = (0.86 + 0.34 * night) * wet;
      // §29 用户「远看还是太淡」抬到 0.98；§30 去掉大柔晕后只剩尖刺，
      // 覆盖面积骤减，白天再抬一档到 1.06（夜里压回 1.20 免得过曝）。
      raysMat.uniforms.uAlphaK.value = (1.06 + 0.14 * night) * wet;
      dustMat.uniforms.uAlphaK.value = (0.90 + 0.40 * night) * wet;
    },
    update(t, camera) {
      halo.quaternion.copy(camera.quaternion);   // 背光霭始终正对镜头
      rays.quaternion.copy(camera.quaternion);   // 放射扇面同样 billboard，否则侧看会压成一条
    },
  };
}
