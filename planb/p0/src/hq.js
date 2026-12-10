/* =============================================================
 * plan b · HQ 画质档位（§51）
 *
 * 这是「并行 plan b」的唯一总开关，只影响视觉，不改任何功能。
 *   ?q=ultra（默认）  极致：DPR 2.2 + MSAA 4 + 5×5 Kuwahara + 8 邻域描边
 *                     + 4 层宣纸纤维 + 4× 贴图 + 细分几何 + 3× 密度
 *   ?q=high            均衡：DPR 1.8 + MSAA 2 + 4×4 Kuwahara + 8 邻域
 *                     + 4× 贴图 + 2× 细分 + 2× 密度（弱设备/笔记本推荐）
 *   ?q=std             对照：参数与线上 v48a 原版逐项一致
 *
 * 之所以用 URL 档位而不是改死：本机 git push 不通、部署走静态托管，
 * 一个链接加个 query 就能在「原画质 / 均衡 / 极致」之间来回切，方便并排比对；
 * 万一某台设备吃不消，把 ?q=high 或 ?q=std 加上即可立刻回退，不必回滚代码。
 *
 * 注意：hq.js 被 p0/src 与 p1/src 同时引用（p1 走 ../../p0/src/hq.js），
 * 且 p1 的 post/vista/worldstate 本来就来自 p0，所以一份档位贯穿两套场景。
 * ============================================================= */
const q = new URLSearchParams(location.search).get('q');
export const LEVEL = q === 'std' ? 'std' : q === 'high' ? 'high' : 'ultra';

const T = {
  std: {
    dprCap: 1.6, msaa: 0, kuwaN: 3, edgeDirs: 4, stdPaper: true, bleed: false,
    texK: 1, aniso: 4,
    terrainSeg: 200, mountainRings: 56, geomK: 1, ringsK: 1, densityK: 1, bambooK: 1,
  },
  high: {
    dprCap: 1.8, msaa: 2, kuwaN: 4, edgeDirs: 8, stdPaper: false, bleed: true,
    texK: 4, aniso: 16,
    terrainSeg: 320, mountainRings: 112, geomK: 2, ringsK: 2, densityK: 2, bambooK: 2,
  },
  ultra: {
    dprCap: 2.2, msaa: 4, kuwaN: 5, edgeDirs: 8, stdPaper: false, bleed: true,
    texK: 4, aniso: 16,
    terrainSeg: 400, mountainRings: 168, geomK: 2, ringsK: 3, densityK: 3, bambooK: 2,
  },
}[LEVEL];

export const HQ = { ...T, level: LEVEL, std: LEVEL === 'std' };

/* GLSL 里 4/8 邻域方向表的源码（std 档保持原版 4 邻域顺序） */
export const EDGE_DIRS_GLSL = (() => {
  const d4 = [[1,0],[-1,0],[0,1],[0,-1]];
  const d8 = [...d4, [1,1],[1,-1],[-1,1],[-1,-1]];
  const arr = HQ.edgeDirs === 8 ? d8 : d4;
  return `vec2 dirs[${arr.length}];\n` +
    arr.map(([x,y],i) => `  dirs[${i}] = vec2(${x.toFixed(1)}, ${y.toFixed(1)});`).join('\n');
})();
