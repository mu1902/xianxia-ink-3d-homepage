// 共享 GLSL 片段：Simplex 3D 噪声（Ashima）+ fbm + 哈希
export const NOISE_GLSL = /* glsl */`
vec3 mod289(vec3 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x*34.0)+1.0)*x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}

float fbm3(vec3 p, int oct){
  float s = 0.0, a = 0.5;
  for(int i = 0; i < 6; i++){
    if(i >= oct) break;
    s += a * snoise(p);
    p *= 2.02;
    a *= 0.5;
  }
  return s;
}
`;

// 地形材质：皴擦（法线扰动）+ 阶跃光照 + 积墨 + 纸色雾
export const TERRAIN_VERT = /* glsl */`
${NOISE_GLSL}
varying vec3 vNormalW;
varying vec3 vWorld;
varying float vH;

void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vH = wp.y;

  vec3 n = normal;

  // 大尺度皴：低频噪声扰动法线朝向，制造石纹起伏
  // 水平面少扰动（否则顶台会整片变黑），陡崖多扰动
  float flatness = abs(n.y);
  float pert = mix(0.46, 0.10, flatness);

  float s1 = snoise(wp.xyz * 0.018);
  float s2 = snoise(wp.xyz * 0.018 + 31.7);
  float s3 = snoise(wp.xyz * 0.018 + 77.1);
  n = normalize(n + vec3(s1 * pert, s2 * pert * 0.35, s3 * pert));

  // 笔触皴：竖向拉长的噪声，模拟披麻皴的纵向笔痕
  float brush = snoise(vec3(wp.x * 0.09, wp.y * 0.45, wp.z * 0.09));
  n.x += brush * 0.16 * (1.0 - flatness);
  n.z += brush * 0.12 * (1.0 - flatness);

  vNormalW = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const TERRAIN_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3 uPaper;
uniform vec3 uInkDeep;
uniform vec3 uInkMid;
uniform vec3 uLightDir;
uniform float uFogDensity;
uniform float uHeightFog;

varying vec3 vNormalW;
varying vec3 vWorld;
varying float vH;

void main(){
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));

  // 四阶墨色：焦 / 浓 / 重 / 淡 / 留白
  float t1 = smoothstep(-0.06, 0.09, ndl);
  float t2 = smoothstep( 0.09, 0.21, ndl);
  float t3 = smoothstep( 0.23, 0.40, ndl);
  float t4 = smoothstep( 0.42, 0.60, ndl);

  vec3 col = uInkDeep;                                   // 焦墨（背光崖壁）
  col = mix(col, uInkMid, t1);                           // 浓墨
  col = mix(col, mix(uInkMid, uPaper, 0.55), t2);        // 重墨
  col = mix(col, uPaper * 0.965, t3);                    // 淡墨
  col = mix(col, uPaper, t4);                            // 留白（受光面）

  // 皴擦肌理：粗长笔痕，模拟披麻皴（尺度要够大，否则像噪点）
  float brush = fbm3(vWorld * vec3(0.055, 0.20, 0.055), 4);
  brush = smoothstep(-0.50, 0.45, brush);
  col *= mix(0.78, 1.10, brush);

  // 横向石纹：拉出层理，破掉"锥体感"
  float strata = snoise(vec3(vWorld.x * 0.014, vWorld.y * 0.10, vWorld.z * 0.014));
  col *= 1.0 + strata * 0.075;

  // 山脚积墨
  float foot = 1.0 - smoothstep(0.0, 150.0, vH);
  col = mix(col, uInkDeep, foot * 0.42);

  // 山脊受光留白
  float ridgeHi = smoothstep(150.0, 420.0, vH) * smoothstep(0.60, 0.95, ndl);
  col = mix(col, uPaper, ridgeHi * 0.45);

  // 雾气：距离雾 + 高度雾，雾色恒为纸色
  float dist = length(vWorld - cameraPosition);
  float fogD = 1.0 - exp(-pow(dist * uFogDensity, 1.55));
  float fogH = (1.0 - smoothstep(-10.0, 130.0, vH)) * uHeightFog;
  float fog = clamp(max(fogD, fogH), 0.0, 0.94);
  col = mix(col, uPaper, fog);

  gl_FragColor = vec4(col, 1.0);
}
`;
