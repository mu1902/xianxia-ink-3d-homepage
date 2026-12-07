import * as THREE from 'three';

/*
 * WorldState：把「系统时间 + 天气」压成一套参数，驱动同一座世界。
 *
 * 设计约束：
 *  1) 这里只算参数，不创建任何几何 / 材质 —— 便于 p0 与 p1 共用。
 *  2) 纸色是唯一的「底色」，一切雾 / 霞 / 远山都向它收敛，画面才不脏。
 *  3) 天气只改「雾浓度、霞光强度、云墨深浅、纸色偏移」四项，不另起一套画法。
 *  4) 夜间不是「白天调暗」，是换一套冷调：墨里带青、纸里带蓝、
 *     月华的散射半径比日晕更宽 —— 见 §20「月华冷调」。
 */

export const WEATHER_LIST = [
  ['clear',    '晴'],
  ['cloudy',   '多云'],
  ['mist',     '雾'],
  ['overcast', '阴'],
  ['rain',     '雨'],
  ['storm',    '雷雨'],
  ['snow',     '雪'],
];

export const SEASON_LIST = [
  ['spring', '春'],
  ['summer', '夏'],
  ['autumn', '秋'],
  ['winter', '冬'],
];

/** 气象季节：3–5 春 / 6–8 夏 / 9–11 秋 / 12–2 冬。@param {number} m 1..12 */
export function seasonOfMonth(m) {
  const k = ((Math.floor(m) % 12) + 12) % 12 + 1;
  if (k === 12 || k <= 2) return 'winter';
  if (k <= 5) return 'spring';
  if (k <= 8) return 'summer';
  return 'autumn';
}
export function systemSeason() { return seasonOfMonth(new Date().getMonth() + 1); }

/*
 * 四季只改神树，不改山形：同一棵焦墨古树，换花色 / 花量 / 枝色。
 * 特意不做「冬天枯枝」——上一轮刚把树冠补密，冬季一枯就退回去了；
 * 冬态是「花转冷白、量少，枝带青」，树冠依旧是团起来的。
 */
const SEASON_CFG = {
  // leafK 是「枝干染季节色的强度」：0.10 那档在焦墨枝上完全看不出来，
  // 花团才是主视觉，但枝色要跟着走一点，四季才不像只换了个滤镜。
  // 冬花不能用接近纸色的冷白（#C9CFD0）：压在浅色天空上等于没有，
  // 冬季看起来就只是「树掉了花」。改成淡墨青，读作枝上覆的雾凇 / 雪粒。
  /* §36 用户「树冠上的四季装饰再茂盛一点，冬季能酌情稀疏一点」：
   * 花点 / 花团基数在 summit.js 里已整体加大（340→560、150→300），这里再抬
   * 夏秋，让三季明显更满；冬季压到 0.30 —— 绝对量与改动前基本持平、甚至略少，
   * 于是与大幅加密的春夏秋拉开「繁茂 vs 清疏」对比，而不是跟着一起变密。 */
  spring: { label: '春', petal: '#C97A76', density: 1.00, leaf: '#7A8462', leafK: 0.26, wash: '#F5F2E6' },
  summer: { label: '夏', petal: '#B0392E', density: 0.94, leaf: '#4F5C4A', leafK: 0.36, wash: '#F6F6EC' },
  autumn: { label: '秋', petal: '#C4703A', density: 0.98, leaf: '#8A6238', leafK: 0.34, wash: '#F3E9D8' },
  winter: { label: '冬', petal: '#8FA2B0', density: 0.26, leaf: '#6C7A84', leafK: 0.20, wash: '#EDF1F2' },
};

const PAPER_KEYS = [
  [0,    '#BCCBD2'],   // 深夜：墨蓝纸（原 #C4CED1 偏灰，夜里不够冷）
  [4.5,  '#C6D2D6'],
  [6.5,  '#E9E4D6'],
  [9,    '#F4F0E5'],
  [12,   '#F8F6EF'],
  [15.5, '#F6EFE0'],
  [18,   '#F2E2CB'],
  [19.5, '#E3D1C4'],
  [21.5, '#9DB4C4'],   // 入夜：直接压到冷青蓝，月色才立得住
  [24,   '#BCCBD2'],
];

const CFG = {
  clear:    { label: '晴',   fogK: 1.00, glowK: 1.00, cloudK: 1.00, bias: 0.00, wash: '#F8F6EF' },
  // 多云：云多但仍有云隙光，所以 glowK 不能压到阴天那么低，日盘留半透明
  cloudy:   { label: '多云', fogK: 1.12, glowK: 0.66, cloudK: 1.48, bias: 0.04, wash: '#EFF0EA' },
  mist:     { label: '雾',   fogK: 2.20, glowK: 0.60, cloudK: 0.58, bias: 0.06, wash: '#F3F4EF' },
  overcast: { label: '阴',   fogK: 1.40, glowK: 0.26, cloudK: 1.38, bias: 0.07, wash: '#E4E6E2' },
  rain:     { label: '雨',   fogK: 1.75, glowK: 0.10, cloudK: 1.70, bias: 0.11, wash: '#D9DFE0' },
  // 雷雨：复用雨丝，但云更厚、纸色更冷、霞光几乎全灭
  storm:    { label: '雷雨', fogK: 2.10, glowK: 0.04, cloudK: 2.05, bias: 0.15, wash: '#CFD7DA' },
  snow:     { label: '雪',   fogK: 1.50, glowK: 0.48, cloudK: 0.48, bias: 0.08, wash: '#F5F7F5' },
};

const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function sampleKeys(t) {
  const h = ((t % 24) + 24) % 24;
  for (let i = 0; i < PAPER_KEYS.length - 1; i++) {
    const [t0, c0] = PAPER_KEYS[i];
    const [t1, c1] = PAPER_KEYS[i + 1];
    if (h >= t0 && h <= t1) {
      return new THREE.Color(c0).lerp(new THREE.Color(c1), (h - t0) / (t1 - t0));
    }
  }
  return new THREE.Color(PAPER_KEYS[0][1]);
}

const C_GOLD = new THREE.Color('#E9CE96');   // 低角度金
const C_WARM = new THREE.Color('#E39A5E');   // 霞的基准（朱砂系，呼应石碑）
const C_DAWN = new THREE.Color('#EBC6A4');   // 朝霞：清金带粉，湿气未散
const C_DUSK = new THREE.Color('#D46B3C');   // 晚霞：浓朱橙，一日最饱和
const C_MOON = new THREE.Color('#9DBCCB');   // 月华冷青
const C_SUN  = new THREE.Color('#C8543C');   // 日盘朱砂
const C_DISC = new THREE.Color('#F3F1E6');   // 月盘纸白

/**
 * @param {number} hour     0..24，系统时间或手动覆盖
 * @param {string} weather  clear | cloudy | mist | overcast | rain | storm | snow
 * @param {string|number} season  spring|summer|autumn|winter，或月份 1..12；缺省取系统月份
 * @returns 全套渲染参数（THREE.Color / Vector3 均为新对象，可直接 copy 进 uniform）
 */
export function computeWorldState(hour, weather = 'clear', season) {
  const cfg = CFG[weather] || CFG.clear;
  const h = ((hour % 24) + 24) % 24;
  const sKey = typeof season === 'number' ? seasonOfMonth(season)
             : (SEASON_CFG[season] ? season : systemSeason());
  const sc = SEASON_CFG[sKey] || SEASON_CFG.spring;

  /* 纸色：时段曲线 → 天气洗染 → 季节微染（只 5%，不夺时段主调） */
  const paper = sampleKeys(h);
  paper.lerp(new THREE.Color(cfg.wash), Math.abs(cfg.bias) * 1.25);
  paper.lerp(new THREE.Color(sc.wash), 0.05);

  /* 太阳高度：6 点出、12 点最高、18 点落；夜里为负 */
  const alt = Math.sin(((h - 6) / 12) * Math.PI);
  const sunUp = Math.max(0, alt);
  const day = smooth(-0.10, 0.24, alt);
  const night = 1 - day;

  /* 墨色：夜里整体提亮（宣纸不吃死黑），且三通道不等量抬升 ——
   * 蓝抬得最多、红最少，浓墨就转成「墨青」。旧版三通道同量抬，
   * 夜景只是变浅的灰，没有月色。 */
  const nb = night * 0.10;
  const inkDeep = new THREE.Color().setRGB(
    0.141 + nb * 0.62,
    0.141 + nb * 0.90,
    0.122 + nb * 1.34,
  );
  const inkMid = new THREE.Color().setRGB(
    0.352 + night * 0.10,
    0.345 + night * 0.15,
    0.315 + night * 0.25,
  );

  /* 日月都走完整的东 → 西弧线。
   * 旧版月亮沿用白天的 ang：h>18 之后 ang 越过 0 继续变负，cos 只是往回走，
   * 月盘在夜里几乎不横移 —— 用户问「位置会随时间偏移吗」正是这么来的。
   * 夜里独立把 18 → 次日 6 映射成 0..12 的相位，月亮才真的东升西落。 */
  const ang = Math.PI * (1 - (h - 6) / 12);
  const sunDir = new THREE.Vector3(
    Math.cos(ang) * 1.05,
    0.16 + sunUp * 0.62,
    0.22,
  ).normalize();
  const nh = h >= 18 ? h - 18 : h + 6;          // 夜相位 0..12
  const mang = Math.PI * (1 - nh / 12);
  const moonAlt = Math.sin((nh / 12) * Math.PI);
  const moonDir = new THREE.Vector3(
    Math.cos(mang) * 0.95,
    0.20 + moonAlt * 0.52,
    0.18,
  ).normalize();
  const lightDir = day > 0.5 ? sunDir : moonDir;

  /* 霞光：朝霞清、晚霞浓。
   * 旧版日出日落共用同一个 C_WARM，只是同一条高度曲线的两端，颜色完全一样 ——
   * 要「早上朝霞、傍晚晚霞」，必须按 12 点分色，而不只是按太阳高度。 */
  const low = 1 - smooth(0.16, 0.74, sunUp);
  const dawnK = 1 - smooth(10.5, 13.5, h);      // 上午 → 1
  const duskK = 1 - dawnK;                       // 下午 → 1
  const warm = C_DAWN.clone().lerp(C_DUSK, duskK);
  const sunColor = day > 0.12
    ? C_GOLD.clone().lerp(warm, low * 0.88)
    : C_MOON.clone();
  // 晚霞比朝霞浓 15%（只在白天加成，夜里仍是冷月华 0.52）
  const glow = clamp01(
    (low * day * 0.95 + night * 0.52) * cfg.glowK
    * (1.0 + duskK * low * day * 0.15),
  );

  /* 日 / 月盘：必须高过主峰（顶约 1090），否则「太阳挂在山腰」，一眼假。
   * x 随弧线从 -980（东）走到 +980（西），y 随高度角升降 —— 时刻一变，位置就变。
   * 月亮用独立的夜相位，所以夜里也不是钉在天上不动。 */
  const isSun = day > 0.5;
  const discPos = new THREE.Vector3(
    (isSun ? sunDir.x : moonDir.x) * 980,
    600 + (isSun ? sunUp : moonAlt) * 660,
    -1150,
  );
  // 月盘掺一点冷青、月晕掺一点纸白：纯白的盘 + 纯青的晕会脱节
  const discColor = isSun ? C_SUN.clone() : C_DISC.clone().lerp(C_MOON, 0.16);
  // 日晕同样朝清晚浓：上午偏金粉，傍晚偏朱橙
  const discGlow = isSun
    ? warm.clone().lerp(C_GOLD, 0.30 - duskK * 0.12)
    : C_MOON.clone().lerp(C_DISC, 0.22);

  /* 水面波光：与霞光（glow）不是一回事。
   * glow 是「天空被染暖」，波光是「有没有一束直射光打在水面上」——
   * 阴天霞光可以很浓（晚霞透云），但水面绝不会碎金；雨天水面被雨点打碎，
   * 更不该闪。所以单独一条通道，只由天气通透度 × 昼夜决定。
   * 夜里留 0.46 是给月华的：月光在水面也是一条冷银光带，只是弱得多。 */
  const sparkleW = {
    clear: 1.00, cloudy: 0.52, mist: 0.20, overcast: 0.18,
    rain: 0.06, storm: 0.03, snow: 0.34,
  }[weather] ?? 1.00;
  const sparkle = clamp01(sparkleW * (day * 1.0 + night * 0.46));

  /* 日 / 月盘的天气遮蔽。
   * 只压 glowK 是不够的：它只管霞光散射，红日本体照样挂在云海里，
   * 「雨天出红日」是最容易被一眼看穿的假。多云留云隙残影，雨雪完全隐去。 */
  const discAlpha = (weather === 'rain' || weather === 'storm') ? 0
    : weather === 'overcast' ? 0.10
      : weather === 'mist' ? 0.28
        : weather === 'cloudy' ? 0.42
          : weather === 'snow' ? 0.34
            : 1;

  /* 远山：随纸色与天气一起走，越远越淡 */
  const farColors = [
    paper.clone().lerp(new THREE.Color('#B9B7AC'), 0.30 * cfg.cloudK),
    paper.clone().lerp(new THREE.Color('#8E8C84'), 0.42 * cfg.cloudK),
    paper.clone().lerp(new THREE.Color('#6E6C66'), 0.50 * cfg.cloudK),
  ];

  return {
    hour: h,
    weather,
    weatherLabel: cfg.label,
    season: sKey,
    seasonLabel: sc.label,
    seasonCfg: {
      petalColor: new THREE.Color(sc.petal),
      petalDensity: sc.density,
      leafColor: new THREE.Color(sc.leaf),
      leafK: sc.leafK,
    },
    dawnK,
    duskK,
    moonAlt,
    paper,
    inkDeep,
    inkMid,
    sunDir,
    moonDir,
    lightDir,
    sunAlt: alt,
    day,
    night,
    moonK: night,          // 供天空 / 月盘把散射半径放宽（月华比日晕更散）
    sunColor,
    glow,
    sparkle,
    fogK: cfg.fogK,
    cloudK: cfg.cloudK,
    farColors,
    disc: {
      pos: discPos,
      isSun,
      color: discColor,
      glow: discGlow,
      alpha: discAlpha,
      size: isSun ? 58 : 52,   // 月盘略放大：夜里它是唯一的光源标识
    },
  };
}

/**
 * 联网天气（可选）。Open-Meteo 无需 key，失败静默回退 null。
 * 不自动调用：无头截图必须可复现，天气由 URL / HUD 显式决定。
 * p1 在非截图、未显式指定 ?w= 时会调用一次（见 main.js）。
 */
export async function fetchWeather(lat = 31.23, lon = 121.47) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
              + `&current=weather_code,is_day&timezone=auto`;
    const r = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!r.ok) return null;
    const j = await r.json();
    const c = j.current || {};
    const code = c.weather_code ?? 0;
    let w = 'clear';
    if ([45, 48].includes(code)) w = 'mist';
    else if ([71, 73, 75, 77, 85, 86].includes(code)) w = 'snow';
    else if ([95, 96, 99].includes(code)) w = 'storm';       // 雷暴 → 雷雨
    else if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code)) w = 'rain';
    else if (code === 3) w = 'overcast';                     // 全阴
    else if ([1, 2].includes(code)) w = 'cloudy';             // 晴间多云 / 少云
    return w;
  } catch {
    return null;
  }
}
