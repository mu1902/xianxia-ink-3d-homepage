import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PATH, GATE } from './bamboo.js';

/*
 * P1 · 双视角导航
 *
 * 第一人称不是「自由行走 + 碰撞」，而是沿曲径参数 s 前进：
 *   位置 = PATH.place(s, lateral)，朝向 = 平滑跟随的路径切线 + 鼠标偏移
 * 好处：S 弯天然成立、绝不会穿进竹林、山门处可自动把横向宽度收窄到石隙净宽。
 *
 * 第三人称是「御风俯瞰」（自由环绕），切换用 0.8s 贝塞尔 + 四元数 slerp，
 * 硬切必晕。§34 起不再有 head bob / FOV 动画：入场是原地看动效，
 * 不穿林也不推轨，晕动源已不存在。
 */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const SPEED_S = 4.4 / 168;     // 约 4.4 m/s，路径弧长 ≈168m
const STRAFE = 3.1;            // m/s
const REVEAL_S = 0.905;        // 刚进石隙就起雾散（门轴 0.935）
/* 自动镜头朝向：Δs 与权重（2.5m / 6m / 10m 前视，近大远小） */
const AUTO_LOOK = [[0.018, 0.55], [0.043, 0.30], [0.072, 0.15]];
const AUTO_YAW_K = 4.0;        // 自动段视线跟随时常数（普通行走 2.6）

/* 自动穿林的速度曲线：梯形（缓入 → 匀速 → 缓出）。
 * 不用 easeInOutCubic —— 那会让中段速度冲到均速的 1.5 倍，穿过 2.5m 石隙时像被弹出去；
 * 梯形曲线在末段自然减速，减速区正好压在山门前后，「一线天」的压迫感才落得住。 */
function travelEase(u) {
  const A = 0.20, B = 0.66;                                  // 加速段 / 减速段起点（B 提前，给石隙留时间）
  const total = 0.5 * A + (B - A) + 0.5 * (1 - B);           // 归一化用总位移
  let v;
  if (u < A)      v = 0.5 * u * u / A;
  else if (u < B) v = 0.5 * A + (u - A);
  else { const t = u - B; v = 0.5 * A + (B - A) + t - 0.5 * t * t / (1 - B); }
  return clamp(v / total, 0, 1);
}

export class Navigator {
  constructor(camera, dom, opts = {}) {
    this.camera = camera;
    this.dom = dom;
    this.opts = opts;

    this.mode = 'first';       // 'first' | 'third'
    this.s = 0.0;
    this.lateral = 0;
    this.yaw = 0;              // 鼠标偏航（相对路径切线）
    this.pitch = 0;
    this.followYaw = 0;
    this.eyeH = 1.72;
    /* §34 移除 bob / fovAnim 字段：新入场是原地看动效，不穿林也不推轨，
       操控板上的「行步微晃 / 视野渐开」两个开关已无对应效果。 */

    this.keys = new Set();
    this.locked = false;
    this.enabled = false;      // 「入山」后才允许操作
    this.onReveal = opts.onReveal || (() => {});
    this.onSkip = opts.onSkip || (() => {});
    this.onMode = opts.onMode || (() => {});
    this.revealed = false;
    this.nearStele = false;
    this.push = 0;          // 沿视线的额外前移（穿门后御风前飘）
    this.aimYaw = null;     // 非 null 时视线锁定到此偏航（豁然后对准主峰）
    this.holdYaw = false;   // 引首：视线钉在石碑上，不自动回正到路径切线
    this.auto = null;       // 自动穿林：{ t, dur, s0, freeze, onEnd }
    this.introYaw = null;

    this.transition = null;
    this.tmpQ = new THREE.Quaternion();
    this.tmpM = new THREE.Matrix4();
    this.up = new THREE.Vector3(0, 1, 0);

    this.freeRoam = false;   // open 后解除路径约束：按视线自由飞行（360° 的核心）
    this.freeOffset = new THREE.Vector3();
    this.dragMoved = false;  // 拖拽环视 vs 单击锁鼠标的区分
    this.dragActive = false;

    /* 触屏输入：与键盘共用同一条通道（f 前后 / st 左右 / vert 升降）。
     * 移动端没有 Pointer Lock，摇杆是唯一能「走」的东西 —— 见 §20 移动端。 */
    this.touch = { f: 0, st: 0, vert: 0 };
    this.onSummit = opts.onSummit || (() => {});   // T 键：登顶 / 归位
    this.summitView = false;

    this.controls = new OrbitControls(camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 90;
    this.controls.maxDistance = 5200;
    // 360° 自由视角：放开极角，允许绕到主峰正上方与云海之下。
    // 原先 0.16π~0.62π 把镜头锁在一条窄带里，观众只能「看一个方向」。
    this.controls.maxPolarAngle = Math.PI * 0.985;
    this.controls.minPolarAngle = Math.PI * 0.015;
    this.controls.enablePan = true;
    this.controls.panSpeed = 0.65;
    this.controls.enabled = false;

    camera.rotation.order = 'YXZ';
    this.followYaw = this.baseYaw(this.s);
    this.applyFirstPose(0);

    this._bind();
  }

  baseYaw(s) {
    const t = PATH.tangent(s);
    return Math.atan2(-t.x, -t.z);
  }

  // 山门石隙处把可横移范围收窄，形成「侧身而过」的压迫感
  maxLateral(s) {
    if (s < 0.13) return 3.25;                       // 起点可踏石碑
    if (s > 0.955) return 2.10;                      // 豁然台放宽
    const narrow = smooth(0.855, 0.930, s) * (1 - smooth(0.940, 0.955, s));
    return 1.90 - narrow * 0.98;
  }

  get pos() { return PATH.place(this.s, this.lateral); }

  /* ---------------- 事件 ---------------- */
  _bind() {
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.dom;
    });
    document.addEventListener('mousemove', e => {
      if (!this.enabled || !this.locked || this.mode !== 'first' || this.transition) return;
      this.yaw -= e.movementX * 0.0021;
      // ±85°：能仰头看神树顶、低头看云海。原先 ±49° 把「天」裁掉了
      this.pitch = clamp(this.pitch - e.movementY * 0.0021, -1.48, 1.48);
    });

    /* 拖拽环视：不锁鼠标也能 360° 转头。Pointer Lock 在移动端不可用，
     * 且很多桌面用户不希望被夺走鼠标 —— 这一条保证「自由视角」全平台成立。 */
    let dragX = 0, dragY = 0;
    this.dom.addEventListener('pointerdown', e => {
      if (!this.enabled || this.mode !== 'first' || this.transition || this.locked) return;
      this.dragActive = true;
      this.dragMoved = false;
      dragX = e.clientX; dragY = e.clientY;
    });
    window.addEventListener('pointermove', e => {
      if (!this.dragActive || this.mode !== 'first') return;
      const dx = e.clientX - dragX, dy = e.clientY - dragY;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
      this.yaw -= dx * 0.0042;
      this.pitch = clamp(this.pitch - dy * 0.0042, -1.48, 1.48);
      dragX = e.clientX; dragY = e.clientY;
    });
    window.addEventListener('pointerup', () => {
      this.dragActive = false;
      // 让紧随其后的 click 读得到 dragMoved，再清掉
      setTimeout(() => { this.dragMoved = false; }, 80);
    });
    window.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (k === 'v' && this.enabled && !e.repeat) this.toggleMode();
      if (k === 't' && this.enabled && !e.repeat) this.onSummit();
      if (k === 'e' && this.nearStele && !e.repeat) this.onSkip();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  enter() {
    this.enabled = true;
    this.holdYaw = false;
    if (this.mode === 'first') this.dom.requestPointerLock?.();
  }

  /* 点击石碑之后：时间驱动走完整条竹径，全程不接管鼠标。
   * 入参 dur 是「穿林」本身，不含豁然揭示（揭示在 main 里与末段并行）。 */
  playAutoIntro({ dur = 10.5, onEnd = null } = {}) {
    this.enabled = false;
    this.holdYaw = false;
    this.keys.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    this.auto = { t: 0, dur, s0: this.s, onEnd, freeze: false };
  }

  /* 重走：回到引首定点，所有临时状态清零 */
  resetToIntro() {
    this.auto = null;
    this.transition = null;
    this.enabled = false;
    this.locked = false;
    this.keys.clear();
    this.revealed = false;
    this.aimYaw = null;
    this.nearStele = false;
    this.push = 0;
    this.yaw = 0;
    this.freeRoam = false;
    this.summitView = false;
    this.touch.f = this.touch.st = this.touch.vert = 0;
    this.freeOffset.set(0, 0, 0);
    this.dragActive = false;
    this.dragMoved = false;
    this.mode = 'first';
    this.controls.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
    this.steerCamera('intro');
  }

  /* ---------------- 视角切换 ---------------- */
  toggleMode() {
    if (this.transition) return;
    const toThird = this.mode === 'first';
    const fromPos = this.camera.position.clone();
    const fromQ = this.camera.quaternion.clone();

    let toPos, toQ;
    if (toThird) {
      const base = this.pos;
      // 御风要「看全」：主峰 1200 高，机位只抬到 +118 时树冠必然出画。
      // 抬到 +500、后退到 1910，俯角约 6° —— 既是俯瞰，主峰也还占得住画面。
      toPos = new THREE.Vector3(base.x + 40, base.y + 500, base.z + 550);
      this.controls.target.set(0, 520, -80);
      this.tmpM.lookAt(toPos, this.controls.target, this.up);
      toQ = new THREE.Quaternion().setFromRotationMatrix(this.tmpM);
      if (document.pointerLockElement) document.exitPointerLock();
    } else {
      this.applyFirstPose(0);                       // 先把相机摆回第一人称，取位姿
      toPos = this.camera.position.clone();
      toQ = this.camera.quaternion.clone();
      this.camera.position.copy(fromPos);
      this.camera.quaternion.copy(fromQ);
    }

    this.transition = {
      t: 0, dur: 0.8, toThird, fromPos, fromQ, toPos, toQ,
    };
    this.mode = toThird ? 'third' : 'first';
    this.onMode(this.mode);
  }

  /* ---------------- 位姿 ---------------- */
  applyFirstPose(t) {
    const p = this.pos;
    /* §34 行步微晃已移除：相机高度恒定，视线变化只来自拖拽 / 滚轮。
       t 参数保留是兼容旧调用点，位姿不再随时间起伏。 */
    const fx = -Math.sin(this.followYaw), fz = -Math.cos(this.followYaw);
    this.camera.position.set(
      p.x + fx * this.push + this.freeOffset.x,
      PATH.y + this.eyeH + this.freeOffset.y,
      p.z + fz * this.push + this.freeOffset.z);
    this.camera.rotation.set(this.pitch, this.followYaw + this.yaw, 0);
  }

  steerCamera(stage) {
    // 截图 / 跳过竹径时的定点机位，绕过 pointer lock
    if (stage === 'intro') {
      // 引首：站在径首略偏左，视线右偏约 17°，让石碑落在画面右侧三分之一、
      // 竹径的纵深仍留在左侧 —— 一眼同时看到「路」和「印」。
      this.s = 0;
      this.lateral = -0.55;
      this.followYaw = this.baseYaw(0) - 0.30;
      this.introYaw = this.followYaw;
      this.pitch = 0.0;
      this.holdYaw = true;            // 冻结，等用户点击石碑
      this.auto = null;
      this.revealed = false;
      this.applyFirstPose(0);
      return;
    }
    if (stage === 'open' || stage === 'gate' || stage === 'grove') {
      this.s = stage === 'open' ? 1.0 : (stage === 'gate' ? 0.850 : 0.20);
      // 山门定点：略偏右 0.35m，正对但留一点斜度，两壁内面才都有戏
      this.lateral = stage === 'grove' ? 0.5 : (stage === 'gate' ? -0.35 : 0);
      this.followYaw = this.baseYaw(this.s);
      this.applyFirstPose(0);
    }
  }

  /* ---------------- 每帧 ---------------- */
  update(dt, t) {
    // --- 过渡：0.8s 缓动 + slerp ---
    if (this.transition) {
      const T = this.transition;
      T.t += dt;
      const u = clamp(T.t / T.dur, 0, 1);
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;  // easeInOutCubic
      this.camera.position.lerpVectors(T.fromPos, T.toPos, e);
      this.camera.quaternion.copy(T.fromQ).slerp(T.toQ, e);
      if (u >= 1) {
        const doneThird = T.toThird;
        this.transition = null;
        this.controls.enabled = doneThird;
        if (doneThird) this.controls.update();
        else if (this.enabled) this.dom.requestPointerLock?.();
      }
      return;
    }

    // --- 自动穿林：时间驱动 s，镜头完全接管 ---
    if (this.auto) {
      const A = this.auto;
      if (!A.freeze) A.t += dt;
      const u = clamp(A.t / A.dur, 0, 1);
      this.s = clamp(A.s0 + (1 - A.s0) * travelEase(u), 0, 1.0);

      // 横向与鼠标偏移归零：穿 2.5m 石隙必须走中轴，否则相机会切进崖壁
      const k = 1 - Math.exp(-dt * 2.8);
      this.lateral += (0 - this.lateral) * k;
      this.yaw += (0 - this.yaw) * k;

      // 自动段约 13m/s，切线跟随必须收紧，但也不能只看远处：
      // 单一前视点在 S 弯最左端会「提前切弯」，镜头朝右甩、路面被挤出画面；
      // 只看当前切线又会贴着弯心甩头。取 2.5m / 6m / 10m 三点加权（近大远小），
      // 镜头像推轨一样稳，弯道由近处路面自己表现 —— 这才是「曲径」。
      let ax = 0, az = 0;
      for (const [ds, w] of AUTO_LOOK) {
        // 不 clamp 到 1：终点附近三个前视点会全部退化成同一个点，
        // 方向变成 0 向量、atan2 乱跳（实测末帧会猛甩 90°）。
        // PATH 对 s>1 是线性外推，方向仍是 -z，正好是豁然台的正前方。
        const q = PATH.point(this.s + ds);
        const dx = q.x - this.pos.x, dz = q.z - this.pos.z;
        const len = Math.hypot(dx, dz) || 1;
        ax += dx / len * w;
        az += dz / len * w;
      }
      const target = this.aimYaw !== null ? this.aimYaw
        : (Math.abs(ax) + Math.abs(az) < 1e-6 ? this.followYaw : Math.atan2(-ax, -az));
      let d = target - this.followYaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.followYaw += d * (1 - Math.exp(-dt * AUTO_YAW_K));
      if (A.freeze) this.followYaw = target;   // 定点截帧：无头只有 1~2fps，插值跑不完，直接对齐稳态

      this.applyFirstPose(t);

      // 出林 → 豁然：在「刚进石隙」就开始散雾（比门轴提前 0.03，约 4m）。
      // 若等到门轴才散，穿门只需 0.5s，雾根本来不及退，观众看到的是
      // 一片白幕后面突然蹦出群山；提前一点，山是透过缝隙渐渐显形的。
      if (!this.revealed && this.s >= REVEAL_S) {
        this.revealed = true;
        this.onReveal();
      }
      if (u >= 1) {
        const done = A.onEnd;
        this.auto = null;
        this.s = 1.0;
        if (done) done();
      }
      return;
    }

    if (this.mode === 'third') { this.controls.update(); return; }

    // 引首：等点击，视线钉在石碑方向；否则 update 会把 followYaw 拉回路径
    if (this.holdYaw) { this.applyFirstPose(t); return; }

    // --- 第一人称：输入 → 路径参数 / 自由飞行 ---
    if (this.enabled && (this.locked || this.freeRoam
        || this.touch.f || this.touch.st || this.touch.vert)) {
      // 触屏摇杆与键盘共用同一条输入通道：先取摇杆值，键盘再叠加
      let f = this.touch.f, st = this.touch.st, vert = this.touch.vert;
      // 登顶是「观察位」不是「飞行位」：站在湖上方只允许环视，
      // 否则按 W 会顺着俯角直接扎进山体。
      if (this.summitView) { f = 0; st = 0; vert = 0; }
      if (this.keys.has('w') || this.keys.has('arrowup')) f += 1;
      if (this.keys.has('s') || this.keys.has('arrowdown')) f -= 1;
      if (this.keys.has('d') || this.keys.has('arrowright')) st += 1;
      if (this.keys.has('a') || this.keys.has('arrowleft')) st -= 1;
      // 升降：R / 空格 上升，F 下降。
      // WASD 是「沿视线」飞 —— 抬头按 W 也能升，但视角一歪方向就跟着歪。
      // 高空看全景、贴着崖壁上下挪，需要的是「原地直上直下」，
      // 所以垂直位移单独一个通道，不吃 pitch 也不吃对角 0.707。
      if (this.keys.has('r') || this.keys.has(' ')) vert += 1;
      if (this.keys.has('f')) vert -= 1;
      const fast = this.keys.has('shift') ? 1.7 : 1;
      const boost = fast * (f !== 0 && st !== 0 ? 0.707 : 1);

      if (this.freeRoam) {
        // 豁然后解除曲径的 s/lateral 约束：沿「当前视线」任意方向飞行。
        // 只有「能转头 + 能往任意方向走」才是真正的 360° 自由视角；
        // 抬头朝天按 W 就升空，回头按 W 就走回竹径。
        const yaw = this.followYaw + this.yaw;
        const cp = Math.cos(this.pitch);
        const forward = new THREE.Vector3(-Math.sin(yaw) * cp, Math.sin(this.pitch), -Math.cos(yaw) * cp);
        const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
        const sp = 52 * dt * boost;
        this.freeOffset.addScaledVector(forward, f * sp);
        this.freeOffset.addScaledVector(right, st * sp);
        this.freeOffset.y += vert * 52 * dt * fast;   // 世界垂直，与视线无关
        this.freeOffset.clampLength(0, 2600);   // 别飞出云海边界
      } else {
        this.s = clamp(this.s + f * SPEED_S * boost * dt, 0, 1.06);
        this.lateral = clamp(this.lateral + st * STRAFE * dt,
                             -this.maxLateral(this.s), this.maxLateral(this.s));
      }
    }

    // 视线平滑跟随路径切线：路自己拐了，视野跟着转（曲径通幽）
    const target = this.aimYaw !== null ? this.aimYaw : this.baseYaw(this.s);
    let d = target - this.followYaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.followYaw += d * (1 - Math.exp(-dt * 2.6));

    this.applyFirstPose(t);

    // --- 事件：踏印 / 穿门 ---
    const p = this.pos;
    const sp = this.opts.stelePos;
    this.nearStele = sp ? Math.hypot(p.x - sp.x, p.z - sp.z) < 2.5 && this.s < 0.16 : false;
    if (!this.revealed && this.s >= GATE.s) {
      this.revealed = true;
      this.onReveal();
    }
  }
}
