import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createVista } from './vista.js';
import { InkPost } from './post.js';
import { HQ } from './hq.js';
import {
  computeWorldState, WEATHER_LIST, SEASON_LIST, systemSeason, fetchWeather,
} from './worldstate.js';

/* 关闭色彩管理：让墨色按 sRGB 原值混合，得到扁平、可预测的水墨感 */
THREE.ColorManagement.enabled = false;

/* ---------------- 基础环境 ---------------- */
const renderer = new THREE.WebGLRenderer({
  antialias: true, powerPreference: 'high-performance', stencil: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, HQ.dprCap));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const paper   = new THREE.Color('#F8F6EF');
const inkDeep = new THREE.Color('#24241F');
const inkMid  = new THREE.Color('#5A584F');
scene.background = paper;

// 低机位 + 窄 FOV → 仰视且不畸变；主峰加高到 1100 后机位同步后撤、抬高
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.5, 8000);
camera.position.set(0, 420, 2150);
camera.layers.enable(1);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 620, -40);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.minDistance = 260;
controls.maxDistance = 3000;
controls.maxPolarAngle = Math.PI * 0.60;
controls.minPolarAngle = Math.PI * 0.18;
controls.enablePan = false;
controls.update();

/* ---------------- 远景总装（p0 / p1 共用同一套） ---------------- */
const vista = createVista(camera, { paper, inkDeep, inkMid });
scene.add(vista.group);

const post = new InkPost(renderer);
post.setSize(window.innerWidth, window.innerHeight);

/* ---------------- HUD ---------------- */
const timeSlider  = document.getElementById('time');
const timeVal     = document.getElementById('timeVal');
const weatherSel  = document.getElementById('weather');
const weatherVal  = document.getElementById('weatherVal');
const seasonSel   = document.getElementById('season');
const detailsTgl  = document.getElementById('detailsToggle');
const onlineBtn   = document.getElementById('onlineWeather');
const statEl      = document.getElementById('stat');

const Q = new URLSearchParams(location.search);
if (Q.get('h')) timeSlider.value = Q.get('h');
if (Q.get('w') && WEATHER_LIST.some(w => w[0] === Q.get('w'))) weatherSel.value = Q.get('w');
// 季节默认跟随系统月份；?season= 手动覆盖，与 p1 同一套口径
if (Q.get('season') && SEASON_LIST.some(x => x[0] === Q.get('season')))
  seasonSel.value = Q.get('season');
else seasonSel.value = systemSeason();

let hour = parseFloat(timeSlider.value);
let weather = weatherSel.value;
let season = seasonSel.value;
let lastHour = -999, lastWeather = '', lastSeason = '';

function applyState(h, w, seasonKey = season) {
  const s = computeWorldState(h, w, seasonKey);
  paper.copy(s.paper);
  inkDeep.copy(s.inkDeep);
  inkMid.copy(s.inkMid);
  scene.background = s.paper;
  renderer.setClearColor(s.paper, 1);

  vista.apply(s);
  post.material.uniforms.uInk.value.copy(inkDeep).multiplyScalar(0.92);

  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  timeVal.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  weatherVal.textContent = s.weatherLabel;
  return s;
}

timeSlider.addEventListener('input', () => { hour = parseFloat(timeSlider.value); });
weatherSel.addEventListener('change', () => { weather = weatherSel.value; });
seasonSel.addEventListener('change', () => { season = seasonSel.value; });
detailsTgl.addEventListener('change', () => vista.setDetailsVisible(detailsTgl.checked));
onlineBtn.addEventListener('click', async () => {
  onlineBtn.textContent = '问 天 …';
  const w = await fetchWeather();
  onlineBtn.textContent = '联 网 天 气';
  if (w) { weatherSel.value = w; weather = w; }
});
if (Q.get('d') === '0') {
  detailsTgl.checked = false;
  vista.setDetailsVisible(false);
}

/* ---------------- 自适应 ---------------- */
window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  post.setSize(w, h);
});

/* ---------------- 主循环 ---------------- */
const clock = new THREE.Clock();
let frames = 0, fpsAcc = 0, fps = 0;

function tick() {
  const dt = clock.getDelta();
  const t = clock.getElapsedTime();

  if (Math.abs(hour - lastHour) > 0.001 || weather !== lastWeather || season !== lastSeason) {
    applyState(hour, weather, season);
    lastHour = hour; lastWeather = weather; lastSeason = season;
  }
  vista.update(t);
  controls.update();
  post.render(scene, camera);

  frames++; fpsAcc += dt;
  if (fpsAcc > 0.5) { fps = Math.round(frames / fpsAcc); frames = 0; fpsAcc = 0; }
  // §31 与 p1 同口径：左上角只留 fps
  statEl.textContent = `${fps} fps`;

  requestAnimationFrame(tick);
}

applyState(hour, weather, season);
lastHour = hour; lastWeather = weather; lastSeason = season;
tick();
setTimeout(() => document.getElementById('loading').classList.add('done'), 300);

/* 调试出口：供截图脚本定点取景（山顶特写、御风俯视） */
window.__P0 = {
  camera, controls, vista, scene, applyState,
  get hour() { return hour; },
  get weather() { return weather; },
  get season() { return season; },
};
