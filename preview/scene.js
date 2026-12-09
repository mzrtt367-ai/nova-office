import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { seatPose, supervisorPose, standPose, boneExtents, placeHand, placeLeg, curlFinger, aimFingerAt, aimBone } from '../charpose.js';
import { makeSurface, setScreen, streamScreen, appendScreen, tickScreens, drawBoard, typingIntensity, SCREENS, setScreenRate } from '../screens.js';

const params = new URLSearchParams(location.search);
const ANGLE = params.get('angle') || 'wide';
// the canvas follows the viewport; portrait phones get a 16:9 letterbox so the whole room stays in frame
function viewSize() {
  const vw = Math.max(320, window.innerWidth);
  const vh = Math.max(320, window.innerHeight);
  let w = vw, h = vh;
  if (vw / vh < 16 / 9) h = Math.round(vw * 9 / 16);
  return { w, h, vw, vh };
}
const VIEW0 = viewSize();
const WIDTH = VIEW0.w, HEIGHT = VIEW0.h;
const INFO = { angle: ANGLE, chars: [], errors: [] };
window.__INFO = INFO;

// ---------------------------------------------------------------- palette
const COL = {
  floor: 0x0b0d11,
  wall: 0x14161c,
  wallPanel: 0x181b22,
  desk: 0x191c22,
  deskTop: 0x232830,
  gold: 0xc9a227,
  goldBright: 0xf0cc6a,
  metal: 0x8f959f,
  chair: 0x1a1c21,
};

// ---------------------------------------------------------------- renderer
const SMALL = Math.min(window.innerWidth, window.innerHeight) < 640 ||
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
const CINE = params.get('cine') === '1';

// ------------------------------------------------------------- quality levels
// Three levels. HIGH is exactly the look the room had before this switch. LOW is the lite mode
// for weak integrated graphics (his Windows box runs a Radeon HD 8450G at 1366x768, where the
// cost is fill rate and the shadow pass). MEDIUM sits between them. The choice is remembered in
// this browser as nova.quality and starts at LOW on a first visit; the QUALITY button cycles.
const LEVELS = {
  low:    { pr: 0.75, aa: false, shadow: 512,  basicShadow: true,  cap: 30, screenMs: 220 },
  medium: { pr: 0.90, aa: true,  shadow: 1024, basicShadow: false, cap: 45, screenMs: 140 },
  high:   { pr: 1.00, aa: true,  shadow: 2048, basicShadow: false, cap: 0,  screenMs: 80  }
};
function pickQuality() {
  const q = String(params.get('quality') || '').toLowerCase();
  if (LEVELS[q]) return q;
  if (params.get('lite') === '1') return 'low';     // old links still work
  if (params.get('lite') === '0') return 'high';
  const saved = localStorage.getItem('nova.quality');
  if (LEVELS[saved]) return saved;
  return 'low';
}
const QUALITY = pickQuality();
const Q = LEVELS[QUALITY];
const LITE = QUALITY === 'low';
const renderer = new THREE.WebGLRenderer({ antialias: !SMALL && !CINE && Q.aa, preserveDrawingBuffer: QUALITY === 'high', powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, SMALL ? 1.25 : 1, Q.pr));
renderer.setSize(WIDTH, HEIGHT);
renderer.shadowMap.enabled = !SMALL;
renderer.shadowMap.type = Q.basicShadow ? THREE.BasicShadowMap : THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
function layout() {
  const v = viewSize();
  renderer.setSize(v.w, v.h, true);
  camera.aspect = v.w / v.h;
  camera.updateProjectionMatrix();
  if (composer) composer.setSize(v.w, v.h);
  const el = renderer.domElement;
  el.style.position = 'fixed';
  el.style.width = v.w + 'px';
  el.style.height = v.h + 'px';
  el.style.left = Math.max(0, Math.round((v.vw - v.w) / 2)) + 'px';
  el.style.top = Math.max(0, Math.round((v.vh - v.h) / 2)) + 'px';
}
window.addEventListener('resize', () => { if (window.__READY) layout(); });
window.addEventListener('orientationchange', () => setTimeout(() => { if (window.__READY) layout(); }, 250));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04060a);

const camera = new THREE.PerspectiveCamera(50, WIDTH / HEIGHT, 0.05, 200);
let composer = null;

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;

// ---------------------------------------------------------------- helpers
const FONT = '"DejaVu Sans", Arial, sans-serif';
const MONO = '"DejaVu Sans Mono", "Courier New", monospace';

function canvasTexture(w, h, draw, opts = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (opts.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(opts.repeat[0], opts.repeat[1]); }
  return t;
}
const mat = (color, rough = 0.6, metal = 0.0, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

const practicals = [];
const movers = [];       // posed characters + their rest rotations, for procedural motion
const mouseRigs = [];
const chairRigs = [];   // the chair each character's seat height is solved against    // the desk mouse each character's hand actually rests on
const ceilLights = [];   // ceiling trough lights, dimmable on their own
const ceilGlows = [];    // the glowing strips themselves
let ceilingFactor = 1;
const goldMat = mat(COL.gold, 0.3, 1.0);
const goldEmissive = new THREE.MeshStandardMaterial({ color: 0x2a2008, emissive: 0xffc861, emissiveIntensity: 2.2, roughness: 0.4, metalness: 0.6 });
const deskMat = mat(COL.desk, 0.5, 0.2);
const deskTopMat = mat(COL.deskTop, 1.0, 0.0);
const wallMat = mat(COL.wall, 0.9, 0.05);
const chairMat = mat(COL.chair, 0.75, 0.1);
const darkMetal = mat(0x2a2e36, 0.35, 0.85);

function box(w, h, d, material, x = 0, y = 0, z = 0, rounded = 0) {
  const g = rounded > 0 ? new RoundedBoxGeometry(w, h, d, 3, rounded) : new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(g, material);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- room
const ROOM = { w: 15, d: 12, h: 3.6 };
const BRAND = 'NOVA OFFICE';      // one string for the wall sign and the desktop wallpaper

const floorTex = canvasTexture(512, 512, (ctx, w, h) => {
  ctx.fillStyle = '#0b0e12'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 12000; i++) {
    const a = Math.random() * 0.045;
    ctx.fillStyle = `rgba(${110 + Math.random() * 70},${120 + Math.random() * 70},${140 + Math.random() * 70},${a})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2;
  for (let i = 0; i <= 2; i++) {
    ctx.beginPath(); ctx.moveTo(i * w / 2, 0); ctx.lineTo(i * w / 2, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * h / 2); ctx.lineTo(w, i * h / 2); ctx.stroke();
  }
}, { repeat: [10, 8] });

// floor: big dark plane so the frame never shows a void, plus the polished room floor
const outerFloor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), mat(0x07090c, 0.9, 0.2));
outerFloor.rotation.x = -Math.PI / 2;
outerFloor.position.y = -0.002;
outerFloor.receiveShadow = true;
scene.add(outerFloor);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(ROOM.w, ROOM.d),
  new THREE.MeshStandardMaterial({ map: floorTex, color: 0xb9c1cd, roughness: 0.74, metalness: 0.20, envMapIntensity: 0.30 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

function wall(w, h, x, y, z, rotY) {
  const m = box(w, h, 0.3, wallMat, x, y, z);
  m.rotation.y = rotY;
  m.castShadow = false;
  scene.add(m);
  return m;
}
wall(ROOM.w + 0.6, ROOM.h, 0, ROOM.h / 2, -ROOM.d / 2 - 0.15, 0);
wall(ROOM.d, ROOM.h, -ROOM.w / 2 - 0.15, ROOM.h / 2, 0, Math.PI / 2);
wall(ROOM.d, ROOM.h, ROOM.w / 2 + 0.15, ROOM.h / 2, 0, Math.PI / 2);

// ---------------------------------------------------------------- entrance: near wall with double doors
// The room's +z side was open for the cameras. This closes it with a doorway the entrance
// shot can come through, far enough back that the existing views stay untouched.
const ENTRY_Z = ROOM.d / 2 + 2.2;
const DOOR_W = 1.35, DOOR_H = 2.6;
(function entrance() {
  const vest = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w + 0.3, 2.6),
    new THREE.MeshStandardMaterial({ map: floorTex, color: 0xb9c1cd, roughness: 0.74, metalness: 0.20, envMapIntensity: 0.30 }));
  vest.rotation.x = -Math.PI / 2;
  vest.position.set(0, -0.001, ROOM.d / 2 + 1.15);
  scene.add(vest);
  const sideW = (ROOM.w + 0.6) / 2 - DOOR_W;
  for (const s of [-1, 1]) scene.add(box(sideW, ROOM.h, 0.3, wallMat, s * (DOOR_W + sideW / 2), ROOM.h / 2, ENTRY_Z));
  scene.add(box(DOOR_W * 2, ROOM.h - DOOR_H, 0.3, wallMat, 0, DOOR_H + (ROOM.h - DOOR_H) / 2, ENTRY_Z));
  for (const s of [-1, 1]) scene.add(box(0.06, DOOR_H + 0.06, 0.36, goldMat, s * DOOR_W, DOOR_H / 2, ENTRY_Z));
  scene.add(box(DOOR_W * 2 + 0.12, 0.06, 0.36, goldMat, 0, DOOR_H + 0.03, ENTRY_Z));
  scene.add(box(DOOR_W * 2, 0.014, 0.34, goldMat, 0, 0.007, ENTRY_Z));
  const leafMat = mat(0x14171d, 0.42, 0.5);
  const pivots = [];
  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * DOOR_W, 0, ENTRY_Z);
    const cx = -s * (DOOR_W / 2);
    pivot.add(box(DOOR_W - 0.02, DOOR_H - 0.02, 0.07, leafMat, cx, DOOR_H / 2, 0));
    pivot.add(box(DOOR_W - 0.02, 0.05, 0.075, goldMat, cx, DOOR_H - 0.05, 0));
    pivot.add(box(DOOR_W - 0.02, 0.05, 0.075, goldMat, cx, 0.05, 0));
    pivot.add(box(0.05, DOOR_H - 0.12, 0.075, goldMat, -s * (DOOR_W - 0.05), DOOR_H / 2, 0));
    const slit = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W - 0.42, DOOR_H - 1.0),
      new THREE.MeshPhysicalMaterial({ color: 0x9dbfe0, transparent: true, opacity: 0.10, roughness: 0.06, metalness: 0, side: THREE.DoubleSide }));
    slit.position.set(cx, DOOR_H / 2 + 0.14, 0.04);
    pivot.add(slit);
    scene.add(pivot);
    pivots.push({ g: pivot, s });
  }
  const vestLight = new THREE.PointLight(0xffd6a0, 1.0, 5.5, 2);
  vestLight.position.set(0, 2.7, ENTRY_Z - 0.7);
  scene.add(vestLight);
  practicals.push({ light: vestLight, base: 1.0 });
  window.__doorOpen = (a) => {
    const t = Math.max(0, Math.min(1, a));
    for (const q of pivots) q.g.rotation.y = -q.s * t * 1.5;
  };
  window.__doorOpen(0);
})();

const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), mat(0x2a313c, 0.92, 0.10));
ceiling.rotation.x = Math.PI / 2;
ceiling.position.y = ROOM.h;
scene.add(ceiling);

// wall detailing: panelled lower band, gold reveals, vertical fins
(function wallDetail() {
  const backZ = -ROOM.d / 2 + 0.02;
  const panelMat = mat(COL.wallPanel, 0.8, 0.12);
  scene.add(box(ROOM.w, 1.0, 0.05, panelMat, 0, 0.52, backZ));
  scene.add(box(ROOM.w, 0.025, 0.06, goldMat, 0, 1.03, backZ + 0.01));
  for (let i = -3; i <= 3; i++) {
    scene.add(box(0.03, ROOM.h - 0.05, 0.035, goldMat, i * 2.3, ROOM.h / 2, backZ + 0.015));
  }
  for (const sx of [-1, 1]) {
    const x = sx * (ROOM.w / 2 - 0.02);
    scene.add(box(0.05, 1.0, ROOM.d, panelMat, x, 0.52, 0));
    scene.add(box(0.06, 0.025, ROOM.d, goldMat, x - sx * 0.01, 1.03, 0));
    for (let i = -2; i <= 2; i++) {
      scene.add(box(0.035, ROOM.h - 0.05, 0.03, goldMat, x - sx * 0.02, ROOM.h / 2, i * 2.3));
    }
  }
})();

// ceiling light troughs
for (const z of [-3.4, 0.2, 3.6]) {
  scene.add(box(11.0, 0.07, 0.24, mat(0x14161b, 0.6, 0.5), 0, ROOM.h - 0.04, z));
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xc9a86a });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(10.6, 0.15), glowMat);
  glow.rotation.x = Math.PI / 2;
  glow.position.set(0, ROOM.h - 0.08, z);
  scene.add(glow);
  ceilGlows.push({ mat: glowMat, base: new THREE.Color(0xc9a86a) });
  const cl = new THREE.PointLight(0xffd9a8, 1.7, 13, 2);
  cl.position.set(0, ROOM.h - 0.30, z);
  scene.add(cl);
  ceilLights.push({ light: cl, base: 1.7 });
}

// rug under the worker desks
const rugTex = canvasTexture(1024, 512, (ctx, w, h) => {
  ctx.fillStyle = '#0e1116'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#3a3225'; ctx.lineWidth = 7; ctx.strokeRect(16, 16, w - 32, h - 32);
  ctx.strokeStyle = '#232833'; ctx.lineWidth = 3; ctx.strokeRect(40, 40, w - 80, h - 80);
  for (let i = 0; i < 20000; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.018})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
});
const rug = new THREE.Mesh(new THREE.PlaneGeometry(12.0, 4.4), new THREE.MeshStandardMaterial({ map: rugTex, roughness: 0.95 }));
rug.rotation.x = -Math.PI / 2;
rug.position.set(0, 0.004, 1.55);
rug.receiveShadow = true;
scene.add(rug);

// ---------------------------------------------------------------- furniture
function makeDesk({ w = 2.2, d = 1.15, h = 0.75 } = {}) {
  const g = new THREE.Group();
  g.add(box(w, 0.05, d, deskTopMat, 0, h, 0, 0.012));
  g.add(box(w + 0.015, 0.01, d + 0.015, goldMat, 0, h - 0.031, 0));
  for (const s of [-1, 1]) g.add(box(0.045, h - 0.05, d - 0.08, deskMat, s * (w / 2 - 0.05), (h - 0.05) / 2, 0));
  g.add(box(w - 0.14, 0.4, 0.035, deskMat, 0, h - 0.26, -d / 2 + 0.06));
  g.add(box(w - 0.36, 0.06, 0.14, darkMetal, 0, h - 0.14, -d / 2 + 0.2));
  // pedestal drawer unit under the right-hand end: three drawers with pulls
  const pw = Math.min(0.42, w * 0.26), pd = d - 0.18, px = w / 2 - pw / 2 - 0.10;
  const ph = h - 0.14;
  g.add(box(pw, ph, pd, mat(0x1e2229, 0.6, 0.12), px, ph / 2 + 0.01, 0.02, 0.006));
  for (let i = 0; i < 3; i++) {
    const fy = 0.06 + i * (ph / 3);
    g.add(box(pw - 0.06, ph / 3 - 0.035, 0.02, mat(0x262b33, 0.65, 0.1), px, fy + ph / 6, pd / 2 + 0.025));
    g.add(box(0.11, 0.012, 0.022, darkMetal, px, fy + ph / 6, pd / 2 + 0.042));
  }
  // footrest rail across the knee space
  g.add(box(w - 0.5, 0.022, 0.026, darkMetal, -0.05, 0.15, -d / 2 + 0.24));
  return g;
}

function makeChair(seatTop = 0.485) {
  const g = new THREE.Group();
  const seatY = seatTop - 0.035;              // centre of the cushion
  const colTop = seatY - 0.035, colBot = 0.06;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.35;
    const arm = box(0.30, 0.028, 0.045, darkMetal, Math.cos(a) * 0.15, 0.05, Math.sin(a) * 0.15);
    arm.rotation.y = -a;
    g.add(arm);
    const caster = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), mat(0x0e1013, 0.8, 0.1));
    caster.position.set(Math.cos(a) * 0.29, 0.026, Math.sin(a) * 0.29);
    caster.castShadow = true;
    g.add(caster);
  }
  g.add(box(0.055, colTop - colBot, 0.055, darkMetal, 0, (colTop + colBot) / 2, 0));
  g.add(box(0.5, 0.07, 0.48, chairMat, 0, seatY, 0, 0.03));
  g.add(box(0.5, 0.012, 0.48, darkMetal, 0, seatY - 0.04, 0));
  const back = box(0.42, 0.46, 0.06, chairMat, 0, seatY + 0.27, -0.235, 0.03);
  back.rotation.x = 0.1;
  g.add(back);
  g.add(box(0.37, 0.01, 0.018, darkMetal, 0, seatY + 0.49, -0.21));
  for (const s of [-1, 1]) {
    g.add(box(0.045, 0.025, 0.30, darkMetal, s * 0.265, seatY + 0.235, 0.02));
    g.add(box(0.03, 0.20, 0.03, darkMetal, s * 0.265, seatY + 0.13, -0.02));
    // arm pad
    g.add(box(0.07, 0.028, 0.22, chairMat, s * 0.265, seatY + 0.252, 0.05, 0.012));
  }
  return g;
}


function win11Texture() {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 640;
  const ctx = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const paint = (bg) => {
    const w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);
    if (bg) { ctx.drawImage(bg, 0, 0, w, h); }
    else {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#0b1b33'); g.addColorStop(0.55, '#12305a'); g.addColorStop(1, '#2a1f10');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    const win = (x, y, ww, hh, bar, label) => {
      ctx.fillStyle = 'rgba(8,11,16,0.55)'; ctx.fillRect(x + 6, y + 8, ww, hh);
      ctx.fillStyle = '#1a1f28'; ctx.fillRect(x, y, ww, hh);
      ctx.fillStyle = bar; ctx.fillRect(x, y, ww, 40);
      ctx.fillStyle = '#dfe6f0'; ctx.font = 'bold 20px ' + MONO; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x + 16, y + 22);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      for (let i = 0; i < 3; i++) ctx.fillRect(x + ww - 96 + i * 26, y + 14, 12, 12);
      return { x, y, ww, hh };
    };
    const a = win(60, 96, 452, 286, '#243044', 'Files  ·  ' + BRAND);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? '#2b3648' : '#222b3a';
      ctx.fillRect(a.x + 18, a.y + 58 + i * 54, a.ww - 36, 42);
      ctx.fillStyle = 'rgba(255,176,92,0.8)';
      ctx.fillRect(a.x + 30, a.y + 72 + i * 54, 140, 14);
      ctx.fillStyle = 'rgba(200,212,228,0.35)';
      ctx.fillRect(a.x + 190, a.y + 72 + i * 54, a.ww - 240, 14);
    }
    const b = win(400, 300, 540, 280, '#3a2f14', 'Terminal  ·  nova');
    ctx.font = '19px ' + MONO; ctx.textAlign = 'left';
    const lines = ['> nova dispatch --room', '  gemini     online', '  grok       online', '  openrouter online', '> ok'];
    lines.forEach((t, i) => {
      ctx.fillStyle = i === 0 || i === 4 ? '#ffb05c' : 'rgba(190,205,225,0.8)';
      ctx.fillText(t, b.x + 22, b.y + 74 + i * 38);
    });
    ctx.fillStyle = 'rgba(16,20,28,0.94)'; ctx.fillRect(0, h - 62, w, 62);
    const cx = w / 2, cy = h - 31;
    ctx.fillStyle = '#2f6fd0';
    ctx.fillRect(cx - 168, cy - 14, 14, 14); ctx.fillRect(cx - 150, cy - 14, 14, 14);
    ctx.fillRect(cx - 168, cy + 4, 14, 14); ctx.fillRect(cx - 150, cy + 4, 14, 14);
    const icons = ['#2b3648', '#3a2f14', '#1d3a2a', '#2a2440', '#33383f'];
    icons.forEach((c, i) => {
      ctx.fillStyle = c; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(cx - 116 + i * 56, cy - 17, 34, 34, 8); else ctx.rect(cx - 116 + i * 56, cy - 17, 34, 34);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1.5; ctx.stroke();
    });
    ctx.fillStyle = '#8ea4c4'; ctx.font = '16px ' + MONO; ctx.textAlign = 'right';
    ctx.fillText('22:14', w - 24, cy + 2);
  };
  paint(null);
  const img = new Image();
  img.onload = () => { paint(img); tex.needsUpdate = true; };
  img.src = 'assets/wallpaper-1920x1080.png';
  return tex;
}

function screenTexture({ title, accent, kind = 'code', subtitle = '' }) {
  return canvasTexture(1024, 640, (ctx, w, h) => {
    ctx.fillStyle = '#070a0e'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0c1016'; ctx.fillRect(0, 0, w, 74);
    ctx.fillStyle = accent; ctx.fillRect(0, 72, w, 3);
    ctx.beginPath(); ctx.arc(44, 37, 10, 0, 7); ctx.fillStyle = accent; ctx.fill();
    ctx.fillStyle = '#eef2f8'; ctx.font = `bold 29px ${FONT}`;
    ctx.fillText(title, 68, 47);
    ctx.fillStyle = accent; ctx.font = `bold 19px ${MONO}`;
    ctx.fillText('● LIVE', w - 130, 45);
    ctx.fillStyle = '#49525f'; ctx.font = `17px ${MONO}`;
    ctx.fillText(subtitle || 'session 03 · 14:22', w - 400, 45);

    if (kind === 'chat') {
      ctx.fillStyle = '#0e141d'; ctx.fillRect(28, 92, w - 56, h - 190);
      let y = 108;
      const rows = [0.72, 0.9, 0.58, 0.8, 0.66];
      rows.forEach((frac, i) => {
        const bh = 62;
        ctx.fillStyle = i % 2 ? '#1a2130' : '#141a26';
        ctx.fillRect(40, y, (w - 80) * frac, bh);
        ctx.fillStyle = accent; ctx.fillRect(40, y, 5, bh);
        ctx.fillStyle = '#8b98ad';
        ctx.fillRect(62, y + 16, (w - 80) * frac - 90, 10);
        ctx.fillStyle = '#6b7689';
        ctx.fillRect(62, y + 36, (w - 80) * frac - 210, 10);
        y += bh + 18;
      });
    } else {
      for (let i = 0; i < 16; i++) {
        const y = 104 + i * 26;
        ctx.fillStyle = '#1e2431';
        ctx.fillRect(40, y, 30, 11);
        let x = 88;
        for (let s = 0; s < 4; s++) {
          const len = 50 + Math.random() * 150;
          ctx.fillStyle = Math.random() < 0.16 ? accent : ['#2c3546', '#39445a', '#232c3c'][Math.floor(Math.random() * 3)];
          ctx.globalAlpha = Math.random() < 0.16 ? 0.8 : 0.95;
          ctx.fillRect(x, y, len, 11);
          ctx.globalAlpha = 1;
          x += len + 12;
          if (x > 610) break;
        }
      }
      ctx.fillStyle = '#0a0d12'; ctx.fillRect(648, 104, 336, 236);
      ctx.strokeStyle = '#1a2130'; ctx.strokeRect(648, 104, 336, 236);
      for (let i = 0; i < 8; i++) {
        const bh = 26 + Math.random() * 140;
        ctx.fillStyle = i % 3 === 0 ? accent : '#2a3242';
        ctx.fillRect(668 + i * 39, 330 - bh, 24, bh);
      }
      ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const x = 648 + (i / 40) * 336;
        const y = 420 - Math.sin(i * 0.45) * 14 - Math.random() * 8;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#0c1016'; ctx.fillRect(0, h - 84, w, 84);
    ctx.fillStyle = accent; ctx.fillRect(0, h - 86, w, 2);
    ctx.fillStyle = '#7c8698'; ctx.font = `21px ${MONO}`;
    ctx.fillText(kind === 'routes' ? 'router: 3 providers online' : 'task: build the landing page', 40, h - 36);
    ctx.fillStyle = accent; ctx.font = `bold 21px ${MONO}`;
    ctx.fillText('RUNNING', w - 168, h - 36);
  });
}

function makeMonitor({ w = 0.7, h = 0.42, tex, accent }) {
  const g = new THREE.Group();
  g.add(box(w, h, 0.026, mat(0x0c0e12, 0.4, 0.45), 0, 0, 0, 0.008));
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.028, h - 0.028),
    new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1.6, color: 0x000000, roughness: 1 })
  );
  screen.position.z = 0.015;
  g.add(screen);
  g.add(box(0.045, 0.19, 0.035, darkMetal, 0, -h / 2 - 0.09, -0.008));
  g.add(box(0.26, 0.016, 0.16, darkMetal, 0, -h / 2 - 0.19, 0.0, 0.007));
  const light = new THREE.PointLight(new THREE.Color(accent), 0.28, 1.7, 2);
  light.position.set(0, 0, 0.24);
  g.add(light);
  return g;
}

function makePlaque(text, accent = '#e8c25c') {
  const tex = canvasTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = '#090b0f'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = accent; ctx.lineWidth = 4; ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.fillStyle = accent; ctx.font = `bold 44px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
  const g = new THREE.Group();
  g.add(box(0.42, 0.105, 0.018, mat(0x090b0f, 0.6, 0.2), 0, 0, 0, 0.005));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.40, 0.095),
    new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.7, color: 0x000000, roughness: 1 }));
  face.position.z = 0.011;
  g.add(face);
  return g;
}

function makeKeyboard() {
  const g = new THREE.Group();
  g.add(box(0.42, 0.014, 0.135, mat(0x272d38, 0.55, 0.25), 0, 0.007, 0, 0.005));
  const keyTex = canvasTexture(256, 96, (ctx, w, h) => {
    ctx.fillStyle = '#20262f'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 15; x++) {
      ctx.fillStyle = '#48505e';
      ctx.fillRect(6 + x * 16.4, 8 + y * 17, 13, 13);
    }
  });
  const keys = new THREE.Mesh(new THREE.PlaneGeometry(0.40, 0.12), new THREE.MeshStandardMaterial({ map: keyTex, roughness: 0.85 }));
  keys.rotation.x = -Math.PI / 2;
  keys.position.y = 0.015;
  g.add(keys);
  return g;
}

function makeMouse() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), mat(0x15181f, 0.45, 0.35));
  body.scale.set(1, 0.52, 1.55);
  body.position.y = 0.017;
  body.castShadow = true;
  g.add(body);
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.032), new THREE.MeshBasicMaterial({ color: 0xc9a86a }));
  strip.rotation.x = -Math.PI / 2;
  strip.position.set(0, 0.041, -0.006);
  g.add(strip);
  return g;
}

function makeMug(color = 0x2a2f38) {
  const g = new THREE.Group();
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.1, 20, 1, true), mat(color, 0.6, 0.1, { side: THREE.DoubleSide }));
  cup.position.y = 0.05; cup.castShadow = true; g.add(cup);
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.035, 20), mat(0x24130a, 0.3));
  coffee.rotation.x = -Math.PI / 2; coffee.position.y = 0.088; g.add(coffee);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.007, 8, 16, Math.PI * 1.3), mat(color, 0.6, 0.1));
  handle.position.set(0.044, 0.05, 0); handle.rotation.z = -0.5; g.add(handle);
  return g;
}

function makePlant(scale = 1) {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.11, 0.26, 24), mat(0x12141a, 0.75, 0.25));
  pot.position.y = 0.13; pot.castShadow = true; pot.receiveShadow = true; g.add(pot);
  const soil = new THREE.Mesh(new THREE.CircleGeometry(0.14, 24), mat(0x0a0b0d, 0.95));
  soil.rotation.x = -Math.PI / 2; soil.position.y = 0.255; g.add(soil);
  const leafMat = mat(0x2c5a3c, 0.85, 0.0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.random();
    const r = 0.09 + Math.random() * 0.1;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.1 + Math.random() * 0.05, 10, 8), leafMat);
    leaf.scale.set(0.65, 1.6, 0.65);
    leaf.position.set(Math.cos(a) * r, 0.34 + Math.random() * 0.2, Math.sin(a) * r);
    leaf.rotation.set(Math.random() * 0.4, a, Math.random() * 0.35);
    leaf.castShadow = true;
    g.add(leaf);
  }
  g.scale.setScalar(scale);
  return g;
}

function makeShelf() {
  const g = new THREE.Group();
  const w = 2.2, h = 2.0, d = 0.34;
  g.add(box(w, 0.04, d, deskMat, 0, h, 0));
  for (const s of [-1, 1]) g.add(box(0.04, h, d, deskMat, s * w / 2, h / 2, 0));
  for (const y of [0.5, 1.0, 1.5]) g.add(box(w - 0.08, 0.03, d - 0.03, deskMat, 0, y, 0));
  const cols = [0x2b3038, 0x3a2f24, 0x24303a, 0x3b3a2a, 0x2a2a30, 0x4a3a20];
  for (const y of [0.5, 1.0, 1.5]) {
    let x = -w / 2 + 0.1;
    while (x < w / 2 - 0.2) {
      const bw = 0.045 + Math.random() * 0.055;
      const bh = 0.2 + Math.random() * 0.09;
      g.add(box(bw, bh, 0.18, mat(cols[Math.floor(Math.random() * cols.length)], 0.85, 0.05), x, y + bh / 2 + 0.015, 0));
      x += bw + 0.01;
    }
  }
  return g;
}

function makeNotebook() {
  const g = new THREE.Group();
  g.add(box(0.24, 0.012, 0.17, mat(0x2b2118, 0.9), 0, 0.006, 0, 0.004));
  g.add(box(0.22, 0.008, 0.15, mat(0xd8d2c4, 0.95), 0.005, 0.014, 0, 0.002));
  return g;
}


// ---------------------------------------------------------------- PC towers with RGB
// A real-looking case: chassis shell, grilled front with intake fans, glass side window with
// a frame and a reflected streak, and an interior with depth (board, cooler, RAM, GPU, shroud,
// cable channel) so the glass reads as glass and the RGB reads as lit hardware.
const towers = [];
const TWR = { W: 0.20, H: 0.46, D: 0.44 };
const fanRingGeo = new THREE.TorusGeometry(0.052, 0.007, 8, 26);
const fanHubGeo = new THREE.CircleGeometry(0.022, 16);
const fanBladeGeo = new THREE.BoxGeometry(0.044, 0.013, 0.003);
const fanBladeMat = new THREE.MeshStandardMaterial({ color: 0x14181e, roughness: 0.65, metalness: 0.25, side: THREE.DoubleSide });

// one shared radial gradient for the light the case throws onto the desk
const spillTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(64, 64, 2, 64, 64, 62);
  gr.addColorStop(0, 'rgba(255,255,255,0.55)');
  gr.addColorStop(0.30, 'rgba(255,255,255,0.28)');
  gr.addColorStop(0.62, 'rgba(255,255,255,0.09)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();

function makeFan(rgbMats, { r = 0.052, blades = 0, x = 0, y = 0, z = 0, face = 'x', intensity = 2.4 }) {
  const f = new THREE.Group();
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x0c0f14, emissive: 0xff2a6a, emissiveIntensity: intensity, roughness: 0.35, metalness: 0.1 });
  const ring = new THREE.Mesh(fanRingGeo, ringMat);
  ring.scale.setScalar(r / 0.052);
  const hub = new THREE.Mesh(fanHubGeo, new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.5, metalness: 0.5 }));
  hub.scale.setScalar(r / 0.052);
  f.add(ring, hub);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const b = new THREE.Mesh(fanBladeGeo, fanBladeMat);
    b.position.set(Math.cos(a) * r * 0.58, Math.sin(a) * r * 0.58, 0.002);
    b.rotation.z = a + 0.35;
    b.scale.setScalar(r / 0.052);
    f.add(b);
  }
  if (face === 'x') f.rotation.y = Math.PI / 2;
  else if (face === '-z') f.rotation.y = Math.PI;
  else if (face === '-y') f.rotation.x = Math.PI / 2;
  f.position.set(x, y, z);
  rgbMats.push(ringMat);
  return f;
}

function makeTower(scale = 1, phase = 0) {
  const g = new THREE.Group();
  const { W, H, D } = TWR;
  const rgbMats = [];
  const spillMats = [];
  const frame = mat(0x171a21, 0.42, 0.62);
  const dark = mat(0x1a2029, 0.45, 0.45);
  const grill = mat(0x0d1015, 0.5, 0.5);
  const board = mat(0x1b2a36, 0.5, 0.35, { emissive: 0x16283a, emissiveIntensity: 0.45 });

  // ---- chassis
  g.add(box(0.010, H, D, frame, -W / 2, H / 2, 0));                  // solid side wall
  g.add(box(W, H, 0.010, frame, 0, H / 2, D / 2));                   // rear
  g.add(box(W, 0.010, D, frame, 0, H, 0));                           // roof
  g.add(box(W, 0.010, D, frame, 0, 0.005, 0));                       // floor
  for (let i = 0; i < 5; i++)                                        // front grill slats
    g.add(box(0.006, H - 0.06, 0.005, grill, -W / 2 + 0.022 + i * 0.039, H / 2, -D / 2 + 0.004));
  for (let i = 0; i < 3; i++)                                        // roof vent slots
    g.add(box(W - 0.05, 0.004, 0.05, grill, 0, H + 0.004, -D / 2 + 0.08 + i * 0.07));
  // a thin gold trim line, matching the room
  g.add(box(0.004, 0.004, D - 0.02, goldMat, -W / 2 - 0.004, H - 0.014, 0));

  // ---- interior (all of it sits behind the glass at +x)
  g.add(box(0.006, H - 0.09, D - 0.08, board, 0.020, H / 2 + 0.004, 0.01));   // motherboard tray
  g.add(box(W - 0.05, 0.078, D - 0.04, dark, 0, 0.048, 0));                    // PSU shroud
  g.add(box(W - 0.06, 0.004, D - 0.06, mat(0x212934, 0.5, 0.4), 0, 0.090, 0));  // shroud deck
  // CPU cooler: block plus a fan facing the window
  for (let i = 0; i < 7; i++)
    g.add(box(0.058, 0.108, 0.004, mat(0x39424e, 0.35, 0.7), -0.002, H * 0.70, -0.076 + i * 0.013));
  g.add(box(0.062, 0.006, 0.094, mat(0x2a333f, 0.4, 0.6), -0.002, H * 0.70 + 0.057, -0.037));
  g.add(box(0.062, 0.006, 0.094, mat(0x2a333f, 0.4, 0.6), -0.002, H * 0.70 - 0.057, -0.037));
  // memory sticks
  for (let i = 0; i < 2; i++) {
    g.add(box(0.012, 0.100, 0.017, mat(0x243040, 0.45, 0.45), 0.030, H * 0.68, 0.042 + i * 0.026));
    const ramTop = new THREE.MeshStandardMaterial({ color: 0x0a0c10, emissive: 0xff2a6a, emissiveIntensity: 0.75, roughness: 0.4 });
    g.add(box(0.012, 0.008, 0.017, ramTop, 0.030, H * 0.68 + 0.052, 0.042 + i * 0.026));
    rgbMats.push(ramTop);
  }
  // GPU: shroud, backplate, two fans, edge light bar
  const GPU_Y = H * 0.36;
  g.add(box(0.090, 0.048, 0.255, mat(0x232b36, 0.4, 0.5), 0.045, GPU_Y, -0.02));                    // shroud
  g.add(box(0.084, 0.006, 0.245, mat(0x454d59, 0.32, 0.85), 0.045, GPU_Y + 0.027, -0.02));         // backplate
  for (const z of [-0.085, 0.045]) g.add(makeFan(rgbMats, { r: 0.036, x: 0.045, y: GPU_Y - 0.025, z, face: '-y', intensity: 0.28 }));
  const gpuBar = new THREE.MeshStandardMaterial({ color: 0x0a0c10, emissive: 0x2a6bff, emissiveIntensity: 0.7, roughness: 0.35 });
  g.add(box(0.008, 0.006, 0.248, gpuBar, 0.089, GPU_Y + 0.014, -0.02));                            // edge light along the glass
  rgbMats.push(gpuBar);
  // roof light strip inside the case
  const roofStrip = new THREE.MeshStandardMaterial({ color: 0x0a0c10, emissive: 0xff2a6a, emissiveIntensity: 0.9, roughness: 0.3 });
  g.add(box(0.006, 0.005, D - 0.12, roofStrip, 0.024, H - 0.018, 0));
  g.add(box(0.006, 0.004, D - 0.16, roofStrip, 0.030, 0.096, 0));   // glow line along the shroud
  rgbMats.push(roofStrip);
  // cable channel down the back corner
  g.add(box(0.014, 0.30, 0.014, mat(0x101418, 0.7, 0.2), -0.055, 0.22, D / 2 - 0.05));

  // ---- fans: two intake at the front, one exhaust at the rear
  g.add(makeFan(rgbMats, { r: 0.050, blades: 5, x: 0.0, y: 0.155, z: -D / 2 + 0.030, face: '-z', intensity: 0.38 }));
  g.add(makeFan(rgbMats, { r: 0.050, blades: 5, x: 0.0, y: 0.325, z: -D / 2 + 0.030, face: '-z', intensity: 0.38 }));
  g.add(makeFan(rgbMats, { r: 0.046, x: 0.0, y: H * 0.80, z: D / 2 - 0.026, face: '-z', intensity: 0.35 }));
  // front light bar down the leading edge
  const frontBar = new THREE.MeshStandardMaterial({ color: 0x0a0c10, emissive: 0xff2a6a, emissiveIntensity: 1.0, roughness: 0.3 });
  g.add(box(0.008, H - 0.10, 0.010, frontBar, -W / 2 - 0.008, H / 2, -D / 2 + 0.03));
  rgbMats.push(frontBar);

  // ---- glass side window, with a frame and a reflected streak
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(D - 0.022, H - 0.022),
    new THREE.MeshPhysicalMaterial({
      color: 0x9dbfe0, transparent: true, opacity: 0.045, roughness: 0.05, metalness: 0.0,
      clearcoat: 0.18, clearcoatRoughness: 0.05, side: THREE.DoubleSide, envMapIntensity: 0.55,
    }));
  glass.rotation.y = Math.PI / 2;
  glass.position.set(W / 2 + 0.004, H / 2, 0);
  g.add(glass);
  const frameBar = (w, h, d, y, z) => g.add(box(w, h, d, frame, W / 2 + 0.003, y, z));
  frameBar(0.008, 0.012, D, 0.006, 0);
  frameBar(0.008, 0.012, D, H - 0.006, 0);
  frameBar(0.008, H, 0.012, H / 2, D / 2 - 0.006);
  frameBar(0.008, H, 0.012, H / 2, -D / 2 + 0.006);


  // ---- light: one lamp inside the case that spills out, plus a soft pool on the desk
  const glow = new THREE.PointLight(0xff2a6a, 0.15, 1.7, 2);
  glow.position.set(0.012, H * 0.60, 0);
  g.add(glow);
  const poolMat = new THREE.MeshBasicMaterial({ map: spillTex, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, color: 0xff2a6a });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.05), poolMat);
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0.20, 0.004, 0);
  g.add(pool);
  spillMats.push(poolMat);

  g.scale.setScalar(scale);
  g.userData.rgb = { mats: rgbMats, spill: spillMats, light: glow, phase };
  towers.push(g.userData.rgb);
  return g;
}

// ---------------------------------------------------------------- desk layout
// one desk screen per team member: each monitor is keyed by the person's key in WORKERS

const DESK_Z = 1.30;      // centre of the worker desks
// Desk surface, set from the seated body rather than the other way round: the hips solve to
// 0.415-0.442 once the feet are flat on the floor, so the top sits about 25 cm above them.
const DESK_TOP = 0.685;               // worker desk surface (top slab upper face)
const DESK_H = DESK_TOP - 0.025;      // carcass height under the slab
const KEY_TOP = DESK_TOP + 0.017;     // top of the keycaps
const MOUSE_TOP = DESK_TOP + 0.040;   // top of the mouse shell
const KB_Z = DESK_Z + 0.44;           // keyboard: 13 cm back from the near edge, where the hands fall
const MS_Z = DESK_Z + 0.455;          // mouse, alongside it
const TIP_FIX = 0.025;    // the scanned fingertip sits this far above its own tip marker
const CHAR_Z = 1.91;      // hips of the seated worker: the chair pulled in until the torso is at the desk edge
// The team, left to right as the wide camera sees it: the research pair (Karim, Captain) on the
// left, the build pair (Adam, Layla) on the right, both pods the same size and the same distance
// off the aisle. Nova keeps the raised desk in the middle of the back wall.
const WORKERS = [
  { key: 'karim', name: 'KARIM', role: 'researcher', x: -3.85, z: 1.05, model: 'karim', accent: '#6f9dff', provider: 'gemini' },
  { key: 'captain', name: 'CAPTAIN', role: 'team trainer', x: -2.05, z: 1.05, model: 'captain', accent: '#dfe4ec', provider: 'grok' },
  { key: 'adam', name: 'ADAM', role: 'programmer', x: 2.05, z: 1.05, model: 'adam', accent: '#a98bff', provider: 'openrouter' },
  { key: 'layla', name: 'LAYLA', role: 'designer', x: 3.85, z: 1.05, model: 'layla', accent: '#ffb0c8', provider: 'gemini' },
];

const charSpecs = [];
for (const wkr of WORKERS) {
  const desk = makeDesk({ w: 1.8, d: 1.15, h: DESK_H });
  desk.position.set(wkr.x, 0, wkr.z);
  scene.add(desk);

  const s = { accent: wkr.accent };
  const mon = makeMonitor({ w: 0.74, h: 0.45, tex: makeSurface(wkr.key, { label: wkr.name, accent: s.accent, w: 1024, h: 640 }), accent: s.accent });
  mon.position.set(wkr.x, DESK_TOP + 0.285, wkr.z - 0.34);
  scene.add(mon);

  const kb = makeKeyboard();
  kb.position.set(wkr.x - 0.04, DESK_TOP + 0.002, wkr.z + 0.44);   // close to the desk edge, so the forearm lies down
  scene.add(kb);
  const mouse = makeMouse();
  mouse.position.set(wkr.x + 0.22, DESK_TOP, wkr.z + 0.455);   // nearer the body: a mouse 30 cm out forces a wide elbow on the shorter-forearm rig
  scene.add(mouse);
  mouseRigs.push({ name: wkr.name, mesh: mouse });

  const mug = makeMug();
  mug.position.set(wkr.x - 0.66, DESK_TOP + 0.002, wkr.z + 0.20);
  scene.add(mug);

  const nb = makeNotebook();
  nb.position.set(wkr.x - 0.52, DESK_TOP + 0.002, wkr.z + 0.30);
  nb.rotation.y = 0.2;
  scene.add(nb);

  const plaque = makePlaque(wkr.name, s.accent);
  plaque.position.set(wkr.x, DESK_TOP - 0.11, wkr.z + 0.585);
  plaque.rotation.x = -0.12;
  scene.add(plaque);

  const chair = makeChair(0.345);
  chair.position.set(wkr.x, 0, wkr.z + 0.61);
  chair.rotation.y = Math.PI;
  scene.add(chair);
  chairRigs.push({ name: wkr.name, mesh: chair, seatTop: 0.345 });

  const tower = makeTower(0.82, WORKERS.indexOf(wkr) / WORKERS.length);
  tower.position.set(wkr.x + 0.62, DESK_TOP, wkr.z - 0.10);   // on the desk top, beside the monitor
  tower.rotation.y = -Math.PI / 2;                          // squared to the desk, glass toward the room
  scene.add(tower);

  // loose papers on every desk: the small mess a working office has
  for (let pi = 0; pi < 3; pi++) {
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.295), mat(0xe6e2d8, 0.96));
    paper.rotation.x = -Math.PI / 2;
    paper.rotation.z = (Math.random() - 0.5) * 0.55;
    paper.position.set(wkr.x - 0.36 + pi * 0.07, DESK_TOP + 0.004 + pi * 0.0012, wkr.z + 0.16 + pi * 0.03);
    paper.receiveShadow = true;
    scene.add(paper);
  }

  charSpecs.push({ x: wkr.x, y: 0, z: wkr.z + 0.61, deskZ: wkr.z, faceY: Math.PI, model: wkr.model, name: wkr.name, key: wkr.key, kind: 'worker', seatIx: charSpecs.length });
}

// ---------------------------------------------------------------- supervisor
const PLAT = { w: 7.6, d: 2.9, h: 0.5, z: -4.15 };
scene.add(box(PLAT.w, PLAT.h, PLAT.d, mat(0x101318, 0.72, 0.18), 0, PLAT.h / 2, PLAT.z, 0.02));
scene.add(box(PLAT.w + 0.04, 0.012, PLAT.d + 0.04, mat(0x1b1e25, 0.86, 0.04), 0, PLAT.h + 0.002, PLAT.z));
// glowing edge along the platform front
const edge = new THREE.Mesh(new THREE.BoxGeometry(PLAT.w - 0.3, 0.01, 0.015), goldEmissive);
edge.position.set(0, PLAT.h + 0.012, PLAT.z + PLAT.d / 2 - 0.02);
scene.add(edge);
// step
scene.add(box(3.0, 0.24, 0.5, mat(0x101318, 0.72, 0.18), 0, 0.12, PLAT.z + PLAT.d / 2 + 0.25, 0.02));
scene.add(box(3.0, 0.012, 0.52, goldMat, 0, 0.246, PLAT.z + PLAT.d / 2 + 0.25));

const SUP_Z = -4.95;
const SUP_DESK_TOP = PLAT.h + 0.69;      // surface: about 25 cm above the seated hip, as on the worker desks
const supDesk = makeDesk({ w: 3.3, d: 1.25, h: SUP_DESK_TOP - PLAT.h - 0.025 });
supDesk.position.set(0, PLAT.h, SUP_Z + 0.9);
scene.add(supDesk);

const supMonL = makeMonitor({ w: 0.88, h: 0.53, tex: win11Texture(), accent: '#e8c25c' });
supMonL.position.set(-1.18, SUP_DESK_TOP + 0.32, SUP_Z + 1.20);
supMonL.rotation.y = Math.PI - 0.34;   // screen faces Nova, not the room
scene.add(supMonL);

const supMonR = makeMonitor({ w: 0.66, h: 0.40, tex: makeSurface('sup_workers', { kind: 'board', label: 'WORKERS', accent: '#8fb0ff', w: 1024, h: 512 }), accent: '#8fb0ff' });
supMonR.position.set(1.12, SUP_DESK_TOP + 0.28, SUP_Z + 1.16);
supMonR.rotation.y = Math.PI + 0.34;  // screen faces Nova, not the room
scene.add(supMonR);

const supKb = makeKeyboard();
supKb.position.set(0, SUP_DESK_TOP + 0.002, SUP_Z + 0.20);
scene.add(supKb);

const supPlaque = makePlaque('NOVA', '#e8c25c');
supPlaque.position.set(0, SUP_DESK_TOP - 0.11, SUP_Z + 1.56);
supPlaque.scale.setScalar(1.2);
supPlaque.rotation.x = -0.12;
scene.add(supPlaque);

// ---- wall sign behind Nova: NOVA OFFICE wordmark, lit, with a slow light sweep
const SIGN_TEXT = BRAND;                            // <- wordmark lives in BRAND at the top
// the wall carries the lockup exactly as designed: mark large, wordmark beneath
const signMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
const signTex = new THREE.TextureLoader().load('assets/logo-lockup-2048.png', t => {
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  signMat.map = t;
  signMat.needsUpdate = true;
});
const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.80, 2.28), signMat);
signMesh.position.set(0, 2.36, -5.965);
scene.add(signMesh);
const signLight = new THREE.PointLight(0xffd98a, 1.5, 7.5, 2);
signLight.position.set(0, 2.55, -5.35);
scene.add(signLight);
// slow sweep: a soft band of light travelling across the letters
const sweepTex = canvasTexture(512, 64, (ctx, w, h) => {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,248,222,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
});
const sweepMat = new THREE.MeshBasicMaterial({ map: sweepTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.32 });
const sweepMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 2.28), sweepMat);
sweepMesh.position.set(0, 2.36, -5.955);
scene.add(sweepMesh);
function animSign(ts) {
  sweepMesh.position.x = -1.6 + ((ts * 0.32) % 3.2);      // one pass every ~12 s
}

const NOVA_Z = SUP_Z - 0.17;            // hips behind the supervisor desk, knees just under its edge
const supChair = makeChair(0.345);
supChair.position.set(0, PLAT.h, NOVA_Z);
scene.add(supChair);
chairRigs.push({ name: 'NOVA', mesh: supChair, seatTop: 0.345 });

const novaTower = makeTower(1.0, 0.5);
novaTower.position.set(1.30, SUP_DESK_TOP, SUP_Z + 1.34);  // on her desk, right of the screens
novaTower.rotation.y = -Math.PI / 2;
scene.add(novaTower);

charSpecs.push({ x: 0, y: PLAT.h, z: NOVA_Z, faceY: 0, model: 'manager', name: 'NOVA', key: 'nova', kind: 'super', seatIx: 3 });

// pendant lamp over the supervisor desk
const pendant = new THREE.Group();
const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.24, 0.26, 28, 1, true), mat(0x0d0f13, 0.5, 0.6, { side: THREE.DoubleSide }));
pendant.add(shade);
const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.22, 28), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }));
bulb.rotation.x = Math.PI / 2;
bulb.position.y = -0.12;
pendant.add(bulb);
pendant.position.set(0, ROOM.h - 0.62, SUP_Z + 0.85);
scene.add(pendant);
const pendantLight = new THREE.PointLight(0xffc98a, 2.6, 5, 2);
practicals.push({ light: pendantLight, base: 2.6 });
pendantLight.position.set(0, ROOM.h - 0.75, SUP_Z + 0.85);
scene.add(pendantLight);
scene.add(box(0.02, 0.62, 0.02, darkMetal, 0, ROOM.h - 0.31, SUP_Z + 0.85));

// big wall display behind the supervisor
const wallTex = makeSurface('wall', { kind: 'board', label: 'NOVA', accent: '#e8c25c', w: 2048, h: 900 });
const wallScreen = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 2.0),
  new THREE.MeshStandardMaterial({ map: wallTex, emissiveMap: wallTex, emissive: 0xffffff, emissiveIntensity: 1.1, color: 0x000000, roughness: 1 }));
// the board lives on the back wall, left of the sign, facing the room: the wide and Nova views both
// look straight at it and nothing on Nova's desk stands in front of it
wallScreen.position.set(-3.7, 2.35, -ROOM.d / 2 + 0.06);
wallScreen.rotation.y = 0;
scene.add(wallScreen);
// the app's chat panel and keys panel are still keyed by AI provider, so the three provider
// screens stay alive behind the scenes; the wall board itself shows the six people in the room
for (const [pid, pAccent] of [['gemini', '#6f9dff'], ['grok', '#dfe4ec'], ['openrouter', '#a98bff']]) {
  if (!SCREENS[pid]) makeSurface(pid, { label: pid.toUpperCase(), accent: pAccent, w: 1024, h: 640 });
}
// rows for the wall board: name and role, with the live state each person's own desk screen carries
const BOARD_ORDER = ['karim', 'captain', 'adam', 'layla'];
function boardRows() {
  const rows = BOARD_ORDER.map(k => {
    const w = WORKERS.find(x => x.key === k) || { name: k.toUpperCase(), role: '' };
    const s = SCREENS[k] || {};
    const state = s.status === 'working' ? 'working' : s.status === 'idle' ? 'at the desk' : 'no key set';
    return { label: w.name + '  ·  ' + w.role, status: s.status || 'offline', note: state,
      total: s.total || 0, shown: s.shown || 0 };
  });
  const sv = SCREENS.nova || SCREENS.sup_workers || {};
  rows.push({ label: 'NOVA  ·  office manager', status: sv.status || 'idle', note: 'at the desk', total: 0, shown: 0 });
  return rows;
}
drawBoard(boardRows(), { queue: 0, files: 0 });
scene.add((() => { const f = box(4.76, 2.16, 0.05, mat(0x090a0d, 0.5, 0.3), -3.7, 2.35, -ROOM.d / 2 + 0.02); return f; })());
const backWash = new THREE.PointLight(0xff9f4d, 2.2, 6, 2);
practicals.push({ light: backWash, base: 2.2 });
backWash.position.set(0, 3.1, -5.1);
scene.add(backWash);
const wallGlow = new THREE.PointLight(0xffe0a8, 3.0, 7, 2);
practicals.push({ light: wallGlow, base: 3.0 });
wallGlow.position.set(0, 2.5, -5.2);
scene.add(wallGlow);

// props
const p1 = makePlant(1.25); p1.position.set(-6.6, 0, -4.9); scene.add(p1);
const p2 = makePlant(0.95); p2.position.set(6.7, 0, -4.6); scene.add(p2);
const p3 = makePlant(0.85); p3.position.set(6.6, 0, 4.6); scene.add(p3);
const p4 = makePlant(0.8); p4.position.set(-6.6, 0, 4.4); scene.add(p4);
const pp1 = makePlant(1.0); pp1.position.set(-3.3, PLAT.h, PLAT.z + 0.9); scene.add(pp1);
const pp2 = makePlant(1.0); pp2.position.set(3.3, PLAT.h, PLAT.z + 0.9); scene.add(pp2);

const shelf = makeShelf(); shelf.position.set(7.15, 0, 2.4); shelf.rotation.y = -Math.PI / 2; scene.add(shelf);

// window: sky layer + city silhouette, both driven by the day/night clock
const skyTex = canvasTexture(64, 512, (ctx, w, h) => {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.55, '#c9d6e6'); g.addColorStop(1, '#8e9bb0');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
});
const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, color: 0x0a1424 });
const sky = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 2.35), skyMat);
sky.rotation.y = Math.PI / 2;
sky.position.set(-ROOM.w / 2 + 0.05, 1.95, 0.9);
scene.add(sky);

const cityTex = canvasTexture(1024, 512, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  let x = -20;
  while (x < w + 20) {
    const bw = 40 + Math.random() * 70;
    const bh = 90 + Math.random() * 250;
    const y = h - bh;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, bw, bh);
    for (let wy = y + 14; wy < h - 10; wy += 16) {
      for (let wx = x + 8; wx < x + bw - 8; wx += 14) {
        if (Math.random() < 0.35) {
          ctx.fillStyle = 'rgba(255,214,150,0.95)';
          ctx.fillRect(wx, wy, 6, 8);
        }
      }
    }
    x += bw + 6 + Math.random() * 14;
  }
});
const cityMat = new THREE.MeshBasicMaterial({ map: cityTex, transparent: true, color: 0x0a1018, alphaTest: 0.02 });
const city = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 2.35), cityMat);
city.rotation.y = Math.PI / 2;
city.position.set(-ROOM.w / 2 + 0.055, 1.95, 0.9);
scene.add(city);

const frameMat0 = mat(0x0b0d11, 0.6, 0.4);
scene.add(box(0.1, 0.1, 7.2, frameMat0, -ROOM.w / 2 + 0.06, 3.15, 0.9));
scene.add(box(0.1, 0.1, 7.2, frameMat0, -ROOM.w / 2 + 0.06, 0.76, 0.9));
for (let i = -2; i <= 2; i++) {
  scene.add(box(0.09, 2.4, 0.07, frameMat0, -ROOM.w / 2 + 0.06, 1.95, 0.9 + i * 1.75));
}
const winLight = new THREE.PointLight(0x9db8e0, 3.2, 9, 2);
winLight.position.set(-6.4, 2.2, 0.9);
scene.add(winLight);

// ---------------------------------------------------------------- lights
const ambient = new THREE.AmbientLight(0x1d2532, 0.85);
scene.add(ambient);
const hemi = new THREE.HemisphereLight(0x35435c, 0x0a0d12, 0.55);
scene.add(hemi);

const key = new THREE.DirectionalLight(0xffe9cd, 2.1);
key.position.set(6.5, 8.5, 7.5);
key.target.position.set(-0.5, 0.6, -2);
key.castShadow = true;
key.shadow.mapSize.set(Q.shadow, Q.shadow);
key.shadow.camera.left = -11; key.shadow.camera.right = 11;
key.shadow.camera.top = 11; key.shadow.camera.bottom = -11;
key.shadow.camera.near = 1; key.shadow.camera.far = 40;
key.shadow.bias = -0.0006;
key.shadow.normalBias = 0.02;
scene.add(key, key.target);

const rim = new THREE.DirectionalLight(0x7f9dff, 0.4);
rim.position.set(-9, 5.5, 8);
scene.add(rim);

// cool rim from the platform side: separates the seated figures from the dark chairs
const backRim = new THREE.DirectionalLight(0xbcd2ff, 0.85);
backRim.position.set(-1.5, 3.2, -4.5);
backRim.target.position.set(0, 0.8, 3.0);
scene.add(backRim, backRim.target);

// wall washes
for (const [x, z] of [[-7.0, -1.0], [7.0, -1.0]]) {
  const wl = new THREE.PointLight(0xffbf7a, 1.4, 6.0, 2);
  wl.position.set(x, 2.5, z);
  scene.add(wl);
  practicals.push({ light: wl, base: 1.4 });
}

// ceiling fill: a soft upward wash so the top of a wide frame reads as a room, not a void
for (const fx of [-4.6, 0, 4.6]) {
  const cf = new THREE.PointLight(0xf3e6d2, 0.9, 8.0, 2);
  cf.position.set(fx, 2.45, 0.4);
  scene.add(cf);
  practicals.push({ light: cf, base: 0.9 });
}

for (const wkr of WORKERS) {
  const l = new THREE.PointLight(0xffd6a0, 0.95, 7.5, 2);
  l.position.set(wkr.x, 3.05, wkr.z + 0.35);
  scene.add(l);
  practicals.push({ light: l, base: 0.95 });
}

// ---------------------------------------------------------------- office dressing
// Floor zones: a low-pile rug under each department, so the room reads as an office with areas
// rather than one long bench. Nothing here moves.
function addRug(x, z, w, d, col) {
  const border = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.10, d + 0.10),
    new THREE.MeshStandardMaterial({ color: 0x39414c, roughness: 0.98 }));
  border.rotation.x = -Math.PI / 2; border.position.set(x, 0.0035, z); border.receiveShadow = true;
  scene.add(border);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
    new THREE.MeshStandardMaterial({ color: col, roughness: 1.0 }));
  rug.rotation.x = -Math.PI / 2; rug.position.set(x, 0.0042, z); rug.receiveShadow = true;
  scene.add(rug);
}
// both pods stand on the room's own carpet, so nothing overlaps and no slab edges show on the floor

// wall clock: a real one, with hands, so the room has a time of day
{
  const cg = new THREE.Group();
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.27, 40),
    new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.85 }));
  cg.add(face);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.02, 8, 40), mat(0x14181f, 0.5, 0.6));
  cg.add(rim);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const t = box(0.012, i % 3 === 0 ? 0.05 : 0.028, 0.004, mat(0x1b2027, 0.7, 0.1),
      Math.sin(a) * 0.215, Math.cos(a) * 0.215, 0.008);
    t.rotation.z = -a;
    cg.add(t);
  }
  const hourH = box(0.016, 0.15, 0.006, mat(0x1b2027, 0.6, 0.2), 0, 0.075, 0.014);
  hourH.rotation.z = -0.9;
  cg.add(hourH);
  const minH = box(0.011, 0.21, 0.006, mat(0x1b2027, 0.6, 0.2), 0, 0.105, 0.016);
  minH.rotation.z = 1.9;
  cg.add(minH);
  cg.position.set(4.35, 2.42, -ROOM.d / 2 + 0.04);
  scene.add(cg);
}

// whiteboard on the right wall, with a marker tray and a few strokes on it
{
  const wb = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.15),
    new THREE.MeshStandardMaterial({ color: 0xe8e9e6, roughness: 0.55, metalness: 0.05 }));
  wb.add(panel);
  const frame = box(2.08, 1.23, 0.03, mat(0x14181f, 0.55, 0.3), 0, 0, -0.02);
  wb.add(frame);
  const tray = box(2.0, 0.03, 0.07, darkMetal, 0, -0.60, 0.03);
  wb.add(tray);
  const strokeMat = mat(0x2b3a4a, 0.8, 0.0);
  for (let i = 0; i < 4; i++) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.5 + Math.random() * 0.5, 0.02), strokeMat);
    line.position.set(-0.55 + i * 0.05, 0.36 - i * 0.19, 0.006);
    wb.add(line);
  }
  wb.position.set(ROOM.w / 2 - 0.06, 1.92, -1.30);
  wb.rotation.y = -Math.PI / 2;
  scene.add(wb);
}

// a couple more plants so the room has life at both ends and in the aisle
const p5 = makePlant(1.05); p5.position.set(-6.55, 0, -2.85); scene.add(p5);
// the window corner: a pair of tall plants where the lone desk used to stand
const p9 = makePlant(1.35); p9.position.set(-6.35, 0, -1.35); scene.add(p9);
const p10 = makePlant(1.05); p10.position.set(-6.45, 0, 0.35); scene.add(p10);
const p6 = makePlant(0.9); p6.position.set(-0.95, 0, -1.15); scene.add(p6);
const p7 = makePlant(0.9); p7.position.set(0.95, 0, -1.15); scene.add(p7);
const p8 = makePlant(0.8); p8.position.set(6.5, 0, -1.9); scene.add(p8);

// ---------------------------------------------------------------- characters
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const load = u => new Promise((res, rej) => loader.load(u, res, undefined, rej));

// The team uniform, painted onto the body mesh's own vertex colours: shirt on the spine and arms,
// trousers on the hips and legs, skin left alone on the head and hands. Only meshes that ship
// vertex colours are touched, and only their skinned body mesh; a garment keeps its own material.
// One outfit colour per person, office clothes rather than a uniform: a white shirt, a black one,
// a slate blue, a burgundy and a sage, with trousers kept in muted neutrals. Nova keeps the navy
// suit, and no one else is given navy so she still reads as the manager.
const OUTFIT = {
  nova: { shirt: '#2f3a52', trouser: '#20262f' },
  karim: { shirt: '#e9ebee', trouser: '#3c4149' },
  captain: { shirt: '#25282d', trouser: '#2b2f35' },
  adam: { shirt: '#54719b', trouser: '#343a42' },
  layla: { shirt: '#7a3b4d', trouser: '#3a3037' },
};
const UNI = { shirt: '#9fc4dc', trouser: '#4a5261' };
const SHIRT_BONES = new Set(['spine', 'spine1', 'spine2', 'leftshoulder', 'leftarm', 'leftforearm',
  'rightshoulder', 'rightarm', 'rightforearm']);
const TROUSER_BONES = new Set(['hips', 'leftupleg', 'leftleg', 'leftfoot', 'lefttoebase',
  'rightupleg', 'rightleg', 'rightfoot', 'righttoebase']);
function applyUniform(root, who) {
  const pal = OUTFIT[who] || OUTFIT.karim;
  const shirt = new THREE.Color(pal.shirt), trouser = new THREE.Color(pal.trouser);
  root.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    let col = g.attributes.color;
    if (!col || !g.attributes.skinIndex || !g.attributes.skinWeight || !o.skeleton) return;
    if (!(col.array instanceof Float32Array)) {   // integer colours cannot take a fractional write
      const f = new THREE.BufferAttribute(new Float32Array(col.count * 3), 3);
      for (let i = 0; i < col.count; i++) f.setXYZ(i, col.getX(i), col.getY(i), col.getZ(i));
      g.setAttribute('color', f);
      col = f;
    }
    const names = o.skeleton.bones.map(b2 => String(b2.name || '').toLowerCase());
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    for (let i = 0; i < col.count; i++) {
      let best = -1, bw = -1;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (w > bw) { bw = w; best = si.getComponent(i, k); }
      }
      const nm = names[best] || '';
      if (SHIRT_BONES.has(nm)) col.setXYZ(i, shirt.r, shirt.g, shirt.b);
      else if (TROUSER_BONES.has(nm)) col.setXYZ(i, trouser.r, trouser.g, trouser.b);
      else if (nm === 'neck') {
        const lum = col.getX(i) * 0.2126 + col.getY(i) * 0.7152 + col.getZ(i) * 0.0722;
        if (lum < 0.55) col.setXYZ(i, shirt.r, shirt.g, shirt.b);
      }
    }
    col.needsUpdate = true;
    if (o.material) { o.material.vertexColors = true; o.material.needsUpdate = true; }
  });
}

// The six team models, served from the asset CDN the office was built from (it answers with
// access-control-allow-origin: *, so the page can load them directly). models/<name>.glb is used
// instead whenever that file exists in the repo.
const MODEL_SRC = {
  manager: 'https://polyfork.dev/cdn/salaryman-commuter-4170c1.glb',
  karim: 'https://polyfork.dev/cdn/doctor-d49de0.glb',
  captain: 'https://polyfork.dev/cdn/school-teacher-8b8bfc.glb',
  adam: 'https://polyfork.dev/cdn/seated-office-worker-854671.glb',
  layla: 'https://polyfork.dev/cdn/front-desk-clerk-99f0c2.glb',
};

// ---------------------------------------------------------------- preview: Mizo's two rigs
// office-worker.glb and office-manager.glb are Poly Molly exports with real clip libraries
// (97 and 60 clips). They replace the four desk bodies and the supervisor body, and each one is
// driven by an AnimationMixer instead of the procedural bone motion, so the room reads as people
// working rather than figures holding a pose.
const CLIP_MODEL = {
  karim: 'https://polymolly.dev/api/mcp/files/7faeec87a65bc56d/office-worker_7faeec.glb?s=eyJrIjoiYyIsImlkIjoib2ZmaWNlLXdvcmtlciIsImNsaXBzIjpbImlkbGUiLCJ3YWxrIiwid2F2ZSIsInJlbGF4ZWQiLCJzaXQiLCJzaXRfZGVzayJdLCJmIjoiZ2xiIn0&c=curl',
  captain: 'https://polymolly.dev/api/mcp/files/7faeec87a65bc56d/office-worker_7faeec.glb?s=eyJrIjoiYyIsImlkIjoib2ZmaWNlLXdvcmtlciIsImNsaXBzIjpbImlkbGUiLCJ3YWxrIiwid2F2ZSIsInJlbGF4ZWQiLCJzaXQiLCJzaXRfZGVzayJdLCJmIjoiZ2xiIn0&c=curl',
  adam: 'https://polymolly.dev/api/mcp/files/7faeec87a65bc56d/office-worker_7faeec.glb?s=eyJrIjoiYyIsImlkIjoib2ZmaWNlLXdvcmtlciIsImNsaXBzIjpbImlkbGUiLCJ3YWxrIiwid2F2ZSIsInJlbGF4ZWQiLCJzaXQiLCJzaXRfZGVzayJdLCJmIjoiZ2xiIn0&c=curl',
  layla: 'https://polymolly.dev/api/mcp/files/7faeec87a65bc56d/office-worker_7faeec.glb?s=eyJrIjoiYyIsImlkIjoib2ZmaWNlLXdvcmtlciIsImNsaXBzIjpbImlkbGUiLCJ3YWxrIiwid2F2ZSIsInJlbGF4ZWQiLCJzaXQiLCJzaXRfZGVzayJdLCJmIjoiZ2xiIn0&c=curl',
  manager: 'https://polymolly.dev/api/mcp/files/edba92b4502ebca1/office-manager_edba92.glb?s=eyJrIjoiYyIsImlkIjoib2ZmaWNlLW1hbmFnZXIiLCJjbGlwcyI6WyJpZGxlIiwid2FsayIsIndhdmUiLCJyZWxheGVkIiwic2l0Iiwic2l0X2Rlc2siXSwiZiI6ImdsYiJ9&c=curl',
};
// these two builds carry idle, walk, wave, relaxed, sit and sit_desk only, so the desk loop is
// sit_desk for everyone; the variation comes from where each body starts in the clip and how fast
// it plays, so no two people breathe or shift on the same beat
const CLIP_PLAN = {
  karim: { main: 'sit_desk', seed: 0.0, speed: 1.00 },
  captain: { main: 'sit_desk', seed: 2.1, speed: 0.91 },
  adam: { main: 'sit_desk', seed: 4.3, speed: 1.07 },
  layla: { main: 'sit_desk', seed: 6.0, speed: 0.96 },
  manager: { main: 'sit_desk', seed: 1.4, speed: 0.94 },
};
const mixers = [];

// The mixamo rigs name their meshes after the body part they cover, so the uniform is painted
// per mesh instead of per vertex: garments take the person's shirt or trouser colour, skin keeps
// the palette the model shipped with.
const SHIRT_MESH = /^(spine|chest|upperchest|upperarm|lowerarm|neck)$/i;
const PANT_MESH = /^(hips|upperleg|lowerleg|foot|toe)$/i;
function tintClipRig(root, who) {
  const pal = OUTFIT[who] || OUTFIT.karim;
  const shirt = new THREE.Color(pal.shirt), trouser = new THREE.Color(pal.trouser);
  root.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const nm = String(o.name || '').replace(/[_-](l|r)$/i, '').replace(/[LR]$/, '');
    let c = null;
    if (SHIRT_MESH.test(nm)) c = shirt;
    else if (PANT_MESH.test(nm)) c = trouser;
    if (!c) return;
    o.material = o.material.clone();
    o.material.color = c.clone();
    o.material.vertexColors = !!o.geometry.attributes.color;
    o.material.needsUpdate = true;
  });
}

async function placeCharacter(spec) {
  // every desk sits where its person's pod is, so the pose solve works off this desk, not a global one
  const DESK_Z = spec.deskZ != null ? spec.deskZ : 1.30;
  const KB_Z = DESK_Z + 0.44;
  const MS_Z = DESK_Z + 0.455;
  const gltf = await load(CLIP_MODEL[spec.model] || MODEL_SRC[spec.model] || `models/${spec.model}.glb`);
  const root = gltf.scene;
  root.traverse(o => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      if (o.material) { o.material.envMapIntensity = 0.5; o.material.roughness = Math.min(1, (o.material.roughness ?? 0.8)); }
    }
  });
  root.updateMatrixWorld(true);
  const b0 = new THREE.Box3().setFromObject(root);
  // the clip rigs carry a straighter seated spine than the rigs this room was tuned on, so at the
  // same nominal height they read a head taller next to the desks; 0.94 puts them back in line
  const targetH = (spec.kind === 'super' ? 1.80 : 1.76) * (CLIP_PLAN[spec.model] ? 0.94 : 1);
  root.scale.multiplyScalar(targetH / (b0.max.y - b0.min.y));
  applyUniform(root, spec.key);

  const KEY_PLANE_Y = KEY_TOP;               // top of the keycaps on the worker desks
  const LEANS = [0.0, 0.0, 0.0];   // each worker sits a little differently
  const b = spec.kind === 'super' ? supervisorPose(root) : seatPose(root, { handY: KEY_PLANE_Y + 0.055, lean: LEANS[spec.seatIx % LEANS.length] });
  const _bn = ['abdomen', 'torso', 'chest', 'head', 'upperarml', 'upperarmr', 'lowerarml', 'lowerarmr', 'handl', 'handr',
    'index2l', 'middle2l', 'ring2l', 'pinky2l', 'index2r', 'middle2r', 'ring2r', 'pinky2r'];
  const _base = {};
  for (const n of _bn) if (b[n]) _base[n] = b[n].rotation.clone();
  movers.push({ b, base: _base, phase: movers.length * 1.73, seed: hashSeed(spec.name), kind: spec.kind, name: spec.name, model: spec.model,
    keyY: spec.kind === 'super' ? null : KEY_PLANE_Y,
    mouse: spec.kind === 'super' ? null : { x: spec.x - 0.30, y: DESK_TOP, z: DESK_Z + 0.285 } });



  const ext = boneExtents(root);
  const feetMin = Math.min(...ext.feet.map(v => v.y));
  const groundY = feetMin - 0.045;                 // sole sits just below the ankle bone
  const hipsRel = ext.hips.y - groundY;            // seat height for the chair

  const holder = new THREE.Group();
  holder.add(root);
  holder.position.set(spec.x, spec.y - groundY, spec.z);
  holder.rotation.y = spec.faceY;
  holder.updateMatrixWorld(true);
  scene.add(holder);
  if (spec.kind === 'super') {
    // ---- Nova: the same seated and elbow solve as the workers, on the platform ----
    const GROUND = spec.y || 0;                        // the platform top, not the room floor
    const PN = k => (b[k] ? new THREE.Vector3().setFromMatrixPosition(b[k].matrixWorld) : null);
    const ANK = 0.045;
    const shins = ['l', 'r'].map(sd => {
      const u = PN('upperleg' + sd), l = PN('lowerleg' + sd), f = PN('foot' + sd);
      return (u && l && f) ? ANK + l.distanceTo(f) : null;
    }).filter(v => v != null);
    const hips = ['l', 'r'].map(sd => PN('upperleg' + sd)).filter(Boolean);
    if (shins.length && hips.length) {
      const wantHipY = GROUND + Math.min(...shins);
      const hipNow = Math.min(...hips.map(v => v.y));
      const d2 = hipNow - wantHipY;
      if (Math.abs(d2) > 0.004) { holder.position.y -= d2; holder.updateMatrixWorld(true); }
      const cr = chairRigs.find(c => c.name === spec.name);
      if (cr) cr.mesh.position.y = (wantHipY - 0.085) - cr.seatTop;
      INFO.legs = INFO.legs || [];
      INFO.legs.push({ who: spec.name, hipY: +hipNow.toFixed(3), wantHipY: +wantHipY.toFixed(3), drop: +d2.toFixed(3) });
    }
    for (const sd of ['l', 'r']) {
      const up = b['upperleg' + sd], lo = b['lowerleg' + sd], ft = b['foot' + sd], te = b['foot' + sd + '_end'];
      if (!up || !lo || !ft) continue;
      const sgn = sd === 'l' ? -1 : 1;
      aimBone(up, lo, new THREE.Vector3(sgn * 0.10, 0, -1).normalize());
      aimBone(lo, ft, new THREE.Vector3(0, -1, 0));
      if (te) aimBone(ft, te, new THREE.Vector3(sgn * 0.05, 0, -1).normalize());
      up.updateMatrixWorld(true);
    }
    holder.updateMatrixWorld(true);
    // hands: forearms along her desk with the palms down on it. She faces +z, so the desk is on
    // the +z side of her body and every direction here is the mirror of the workers' solve.
    const wrists = {}, targets = {};
    for (const sd of ['l', 'r']) {
      // he faces +z, so his left arm is on the world +x side: the sign is the mirror of the workers'
      const sgn = sd === 'l' ? 1 : -1;
      // wrists a little inboard of the shoulder, fingers gathered and relaxed the way the
      // workers' hands sit, then the whole hand dropped until the fingertips reach the desk
      const lift = b['index1' + sd] ? 0.055 : 0.030;   // no finger bones: the palm itself sits on the desk
      const T = [spec.x + sgn * 0.30, SUP_DESK_TOP + lift, spec.z + 0.32];
      targets[sd] = T;
      const dirH = new THREE.Vector3(sgn * 0.05, -0.30, 0.95).normalize();
      const BENDS = [0.10, 0.30, 0.24];
      const shape = (target) => {
        const r = placeHand(b, sd, { target, dir: dirH.toArray(), up: [0, 1, 0], elbowDrop: 0.05 });
        if (!r) return null;
        const PB = k => (b[k] ? new THREE.Vector3().setFromMatrixPosition(b[k].matrixWorld) : null);
        const mid1 = PB('middle1' + sd);
        for (const f of ['index', 'middle', 'ring', 'pinky']) {
          const f1 = PB(f + '1' + sd);
          if (!f1 || !mid1) continue;
          const g = mid1.clone().sub(f1);
          const gather = g.lengthSq() > 1e-8 ? g.normalize().toArray() : null;
          curlFinger(b, f, sd, dirH.toArray(), r.axis, BENDS, gather);
        }
        const tip = PB('middle4' + sd);
        return { r, tipY: tip ? tip.y : null };
      };
      let res = shape(T);
      if (res && res.tipY != null) {
        const gap = res.tipY - (SUP_DESK_TOP + 0.004);
        if (Math.abs(gap) > 0.006) res = shape([T[0], T[1] - gap, T[2]]) || res;
      }
      if (res && res.r.wrist) wrists[sd] = [+res.r.wrist.x.toFixed(3), +res.r.wrist.y.toFixed(3), +res.r.wrist.z.toFixed(3)];
      holder.updateMatrixWorld(true);
    }
    INFO.hands = INFO.hands || [];
    const _P2 = k => (b[k] ? new THREE.Vector3().setFromMatrixPosition(b[k].matrixWorld) : null);
    const _f3 = v => (v ? [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)] : null);
    INFO.hands.push({ who: spec.name, deskTop: +SUP_DESK_TOP.toFixed(3), wrists, targets,
      arm: { typing: { shoulder: _f3(_P2('upperarml')), elbow: _f3(_P2('lowerarml')), wrist: _f3(_P2('handl')) },
             mouse: { shoulder: _f3(_P2('upperarmr')), elbow: _f3(_P2('lowerarmr')), wrist: _f3(_P2('handr')) } },
      keyTips: { l: _f3(_P2('index4l')), r: _f3(_P2('index4r')) } });
    INFO.nova = { desk: +SUP_DESK_TOP.toFixed(3), z: +spec.z.toFixed(2) };
  }

  if (spec.kind !== 'super') {
    // Hands are posed by target, not by eye. The mouse is on the -x side of the desk, so the hand
    // with the smaller world x is the mouse hand whatever the rig calls it.
    // side is decided by the SHOULDER bones, which are unambiguous: the arm with the larger
    // world x is the character's right arm (he faces -z), and the mouse sits on that side
    const xL = new THREE.Vector3().setFromMatrixPosition(b.upperarml.matrixWorld).x;
    const xR = new THREE.Vector3().setFromMatrixPosition(b.upperarmr.matrixWorld).x;
    // the character faces -z, so his right hand is on +x: the mouse sits on +x and the hand with
    // the larger world x holds it. Anything else crosses the arms.
    const mSide = xL > xR ? 'l' : 'r';
    const tSide = mSide === 'l' ? 'r' : 'l';
    // placeHand lands the wrist about 100 mm to the -x of the target it is given (measured on both
    // hands of all three rigs), so both targets carry that correction: the fingertips end up over
    // the middle of the keys and the palm over the mouse.
    const kx = spec.x + 0.066, mx = spec.x + 0.32, mz = MS_Z;
    // ---- seat and desk solve, from this rig's own bone lengths ----
    // A seated typist's upper arm hangs straight down with the elbow level with the desk, and the
    // forearm lies along the desk. So the shoulder sits one upper-arm above the desk top.
    const _P = k => (b[k] ? new THREE.Vector3().setFromMatrixPosition(b[k].matrixWorld) : null);
    const ARM = {};
    for (const sd of ['l', 'r']) {
      const u = _P('upperarm' + sd), e = _P('lowerarm' + sd), w = _P('hand' + sd);
      if (u && e && w) ARM[sd] = { L1: u.distanceTo(e), L2: e.distanceTo(w) };
    }
    const armT = ARM[tSide] || ARM.l || { L1: 0.28, L2: 0.25 };
    const shNow = _P('upperarm' + tSide) || _P('upperarml');
    const wantShoulderY = DESK_TOP - 0.024 + armT.L1;   // the elbow sits two centimetres under the desk top
    const dy = Math.max(-0.14, Math.min(0.34, wantShoulderY - shNow.y));
    if (Math.abs(dy) > 0.004) {
      holder.position.y += dy;
      holder.updateMatrixWorld(true);
    }
    holder.updateMatrixWorld(true);
    // ---- legs: a seated body has to reach the floor ----
    // Thighs horizontal and shins vertical put the hips exactly one shin above the ankles, so a rig
    // only reaches the floor if its hips sit that high. Where the desk solve left the body higher
    // than that, the body comes down (and the chair with it) instead of the legs stretching.
    const ANKLE_CLEAR = 0.045;                       // ankle bone above the sole
    const legLen = (sd) => {
      const u = _P('upperleg' + sd), l = _P('lowerleg' + sd), f = _P('foot' + sd);
      return (u && l && f) ? { L1: u.distanceTo(l), L2: l.distanceTo(f) } : null;
    };
    const LL = { l: legLen('l'), r: legLen('r') };
    const shins = ['l', 'r'].filter(s2 => LL[s2]).map(s2 => ANKLE_CLEAR + LL[s2].L2);
    const hipPts = ['l', 'r'].map(s2 => _P('upperleg' + s2)).filter(Boolean);
    if (shins.length && hipPts.length) {
      const wantHipY = Math.min(...shins);
      const hipNow = Math.min(...hipPts.map(v => v.y));
      const drop = hipNow - wantHipY;          // + lowers the body, - lifts it: the feet are the hard constraint
      if (Math.abs(drop) > 0.004) {
        holder.position.y -= drop;
        holder.updateMatrixWorld(true);
      }
      const crl = chairRigs.find(c => c.name === spec.name);
      if (crl) crl.mesh.position.y = (wantHipY - 0.085) - crl.seatTop;
      INFO.legs = INFO.legs || [];
      INFO.legs.push({ who: spec.name, thigh: +(LL.l ? LL.l.L1 : 0).toFixed(3), shinL: +(LL.l ? LL.l.L2 : 0).toFixed(3),
        shinR: +(LL.r ? LL.r.L2 : 0).toFixed(3), hipY: +hipNow.toFixed(3), wantHipY: +wantHipY.toFixed(3),
        drop: +drop.toFixed(3) });
    }

    INFO.seat = INFO.seat || [];
    INFO.seat.push({ who: spec.name, upperArm: +armT.L1.toFixed(3), foreArm: +armT.L2.toFixed(3),
      shoulderY: +(shNow.y + dy).toFixed(3), shoulderAboveDesk: +(shNow.y + dy - DESK_TOP).toFixed(3),
      seatRaise: +dy.toFixed(3) });

    const tSign = -(new THREE.Vector3().setFromMatrixPosition(b['upperarm' + tSide].matrixWorld).x > spec.x ? 1 : -1);
    const mSign = -(new THREE.Vector3().setFromMatrixPosition(b['upperarm' + mSide].matrixWorld).x > spec.x ? 1 : -1);
    const tSgn = tSign, mSgn = mSign;

    // Calibrate the seat from this skeleton's own arm length: if the wrists would have to stretch
    // to reach the keys, move the whole body closer to the desk instead of leaning the shoulders
    // forward. Each rig lands where its own arms want it.
    {
      const armLen = (side) => {
        const u = b['upperarm' + side], l = b['lowerarm' + side], h = b['hand' + side];
        if (!u || !l || !h) return 0;
        const P = (x) => new THREE.Vector3().setFromMatrixPosition(x.matrixWorld);
        return P(u).distanceTo(P(l)) + P(l).distanceTo(P(h));
      };
      const sh = new THREE.Vector3().setFromMatrixPosition(b['upperarm' + tSide].matrixWorld);
      const reach = Math.min(armLen(tSide), armLen(mSide)) || 0.55;
      const want = 0.78 * reach;                       // a bent elbow, not a straight arm
      const got = Math.hypot(kx - sh.x, (DESK_TOP + 0.038) - sh.y, (DESK_Z + 0.330) - sh.z);
      const dz = Math.max(-0.14, Math.min(0.14, got - want));
      if (dz > 0.004) {
        // the body moves back to reach the keys, so the chair has to move with it or the
        // character ends up sitting off the front edge of their own seat
        holder.position.z -= dz;
        holder.updateMatrixWorld(true);
        const crz = chairRigs.find(c => c.name === spec.name);
        if (crz) crz.mesh.position.z -= dz;
      }
      INFO.chars.push({ calibrate: spec.name, reach: +reach.toFixed(3), want: +want.toFixed(3), got: +got.toFixed(3), dz: +dz.toFixed(3) });
    }

    // ---- legs, in the frame the body finally sits in ----
    // Thigh horizontal with a slight outward splay, shin straight down, sole flat on the floor and
    // the foot under the knee. Aimed directly rather than IK'd, so the knee cannot end up behind
    // the hip or off to one side.
    for (const sd of ['l', 'r']) {
      const up = b['upperleg' + sd], lo = b['lowerleg' + sd], ft = b['foot' + sd], te = b['foot' + sd + '_end'];
      if (!up || !lo || !ft) continue;
      const sgn = sd === 'l' ? -1 : 1;
      aimBone(up, lo, new THREE.Vector3(sgn * 0.10, 0.0, -1).normalize());
      aimBone(lo, ft, new THREE.Vector3(0, -1, 0));
      if (te) aimBone(ft, te, new THREE.Vector3(sgn * 0.05, 0, -1).normalize());   // sole dead flat
      up.updateMatrixWorld(true);
    }
    holder.updateMatrixWorld(true);

    // Hands are built from the skeleton's own finger bones: the wrist is placed, then every
    // finger joint is curled by its own amount. The wrist height is then solved so the fingertips
    // land on the key plane instead of hovering or sinking into it.
    // Hands are solved to contact, not to a height above a surface. The wrist is placed from the
    // desk geometry, then each finger is curled until its own fingertip sits on the surface it is
    // meant to touch. A fingertip cannot end up floating, because the curl is searched against the
    // surface height itself rather than set by a fixed bend.
    const FINGERS4 = ['index', 'middle', 'ring', 'pinky'];
    const BEND = {
      index: [0.12, 0.34, 0.30], middle: [0.10, 0.32, 0.30], ring: [0.12, 0.34, 0.30],
      pinky: [0.14, 0.36, 0.30], thumb: [0.16, 0.26, 0.18],
    };
    const tipOf = (f, side) => {
      const v = b[f + '4' + side];
      return v ? new THREE.Vector3().setFromMatrixPosition(v.matrixWorld) : null;
    };
    const tipY = (f, side) => { const p = tipOf(f, side); return p ? p.y : null; };

    // Curl one finger onto `plane`. Which way round the curl axis points is a property of the
    // hand, so both directions are searched and the one whose fingertip reaches the surface wins.
    const solveFinger = (f, side, dir, ax, plane) => {
      let best = { k: 0, axis: ax, d: Infinity };
      for (const sg of [1, -1]) {
        const axis = sg > 0 ? ax : ax.clone().negate();
        for (let i = 0; i <= 26; i++) {
          const k = i * 0.11;
          curlFinger(b, f, side, dir, axis, BEND[f].map(v => v * k));
          holder.updateMatrixWorld(true);
          const y = tipY(f, side);
          if (y == null) break;
          const d = Math.abs(y - plane);
          if (d < best.d) best = { k, axis, d };
        }
      }
      curlFinger(b, f, side, dir, best.axis, BEND[f].map(v => v * best.k));
      holder.updateMatrixWorld(true);
    };

    // Place one hand: wrist first, then lift it until no straight finger hangs below its surface,
    // then curl every finger onto that surface. The seat is never touched, only the hand.
    const poseHand = (side, target, dir, planes) => {
      const t = target.slice();
      const sign = side === tSide ? tSgn : mSgn;
      let r = null;
      // A hand placed from a direction alone can land rolled, with the knuckle line tilted and the
      // little finger left hanging high above the surface. Measure the knuckle line and roll the
      // hand about its own forward axis until that line is level.
      const handBone = b['hand' + side];
      const knuckleTilt = () => {
        const a = b['index1' + side], c = b['pinky1' + side];
        if (!a || !c) return 0;
        const pa = new THREE.Vector3().setFromMatrixPosition(a.matrixWorld);
        const pc = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld);
        const d = pc.sub(pa);
        return Math.atan2(d.y, Math.hypot(d.x, d.z));
      };
      const rollBy = (ang) => {
        if (!handBone || !handBone.parent) return;
        const axis = new THREE.Vector3(...dir).normalize();
        const q = new THREE.Quaternion().setFromAxisAngle(axis, ang);
        const wq = handBone.getWorldQuaternion(new THREE.Quaternion());
        const pq = handBone.parent.getWorldQuaternion(new THREE.Quaternion());
        handBone.quaternion.copy(pq.invert().multiply(q.multiply(wq)));
        handBone.updateMatrixWorld(true);
        holder.updateMatrixWorld(true);
      };
      const levelHand = () => {
        const t0 = knuckleTilt();
        if (Math.abs(t0) < 0.02) return;
        for (const sg of [-1, 1]) {
          rollBy(sg * t0);
          if (Math.abs(knuckleTilt()) < 0.02) return;
          rollBy(-sg * t0);
        }
      };
      for (let pass = 0; pass < 3; pass++) {
        r = placeHand(b, side, { target: t, dir, up: [0, 1, 0], pole: [0.16 * sign, 1, 0.05] });
        holder.updateMatrixWorld(true);
        if (!r) return null;
        levelHand();
        for (const f of FINGERS4) curlFinger(b, f, side, dir, r.axis, [0, 0, 0]);
        curlFinger(b, 'thumb', side, dir, r.axis, [0, 0, 0]);
        holder.updateMatrixWorld(true);
        let need = 0;
        for (const f of FINGERS4) {
          const y = tipY(f, side);
          if (y != null) need = Math.max(need, planes[f] + 0.010 - y);
        }
        if (need <= 0.001) break;
        t[1] += need;
      }
      const ax = r.axis.clone().negate();
      for (const f of FINGERS4) solveFinger(f, side, dir, ax, planes[f]);
      solveFinger('thumb', side, dir, ax, planes.thumb);
      // a finger the bend search could not bring down is aimed straight at the surface instead,
      // which pulls the whole chain onto it rather than leaving the fingertip short
      for (const f of FINGERS4) {
        for (let it = 0; it < 4; it++) {
          const p = tipOf(f, side);
          if (!p || p.y <= planes[f] + 0.006) break;
          aimFingerAt(b, f, side, [p.x, planes[f] + 0.002, p.z]);
          holder.updateMatrixWorld(true);
        }
      }
      holder.updateMatrixWorld(true);
      return r;
    };

    // Hands are shaped, then the wrist is solved to the surface. Every finger is curved through all
    // three joints with the same profile - knuckle lifted, middle joint bent, tip coming down - and
    // the fingers gather toward the middle of the hand instead of splaying. The wrist height is then
    // found by bisection so the lowest fingertip rests exactly on the plane it types on.
    const gatherFinger = (f, side, ang, meanX) => {
      const j1 = b[f + '1' + side];
      if (!j1 || !j1.parent) return;
      // converge sideways about the palm normal: pick the sign that moves this fingertip
      // toward the middle of the hand, so the fan closes without lifting the outer fingers
      const before = tipOf(f, side);
      const axis = new THREE.Vector3(0, 1, 0);
      const wq0 = j1.getWorldQuaternion(new THREE.Quaternion());
      const pq = j1.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      const apply = (a) => {
        const q = new THREE.Quaternion().setFromAxisAngle(axis, a);
        j1.quaternion.copy(pq.clone().multiply(q.multiply(wq0.clone())));
        j1.updateMatrixWorld(true);
      };
      apply(0.06);
      const after = tipOf(f, side);
      const sgn = (before && after && Math.abs(after.x - meanX) < Math.abs(before.x - meanX)) ? 1 : -1;
      apply(0.06 * sgn * (ang / 0.06));
      j1.updateMatrixWorld(true);
    };
    const shapeHand = (side, target, dir, curve, splay, thumbAt, pole, frame) => {
      const r = placeHand(b, side, { target, dir, up: [0, 1, 0], elbowDrop: 0.05 });
      if (!r) return null;
      holder.updateMatrixWorld(true);
      const hand = b['hand' + side];
      if (!hand || !hand.parent) return r;
      const wrist = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld);
      for (const f of FINGERS4) curlFinger(b, f, side, dir, r.axis, [0, 0, 0]);
      holder.updateMatrixWorld(true);
      const mt = tipOf('middle', side), it = tipOf('index', side), pt = tipOf('pinky', side);
      if (!mt || !it || !pt) return r;
      let ax = r.axis.clone().negate();
      // Put the hand's own frame onto a target frame, measured from the rig rather than assumed:
      // Y = wrist to middle tip (the finger axis), X = pinky base to index base (across the
      // knuckles). Forcing both of those onto a target leaves the palm normal - the third axis -
      // vertical, which is what makes a hand sit on a flat surface instead of standing on edge.
      const alignHand = (dirT) => {
        const hand = b['hand' + side], i1 = b['index1' + side], p1 = b['pinky1' + side];
        const mt = tipOf('middle', side);
        if (!hand || !i1 || !p1 || !mt) return null;
        holder.updateMatrixWorld(true);
        const wr = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld);
        const a = mt.clone().sub(wr).normalize();
        const ac = new THREE.Vector3().setFromMatrixPosition(i1.matrixWorld)
          .sub(new THREE.Vector3().setFromMatrixPosition(p1.matrixWorld));
        ac.sub(a.clone().multiplyScalar(ac.dot(a)));
        if (ac.length() < 1e-6) return null;
        ac.normalize();
        const A = new THREE.Matrix4().makeBasis(ac, a, new THREE.Vector3().crossVectors(ac, a));
        const Yd = new THREE.Vector3(...dirT).normalize();
        const Xd = new THREE.Vector3().crossVectors(Yd, new THREE.Vector3(0, 1, 0)).normalize();
        if (Xd.dot(ac) < 0) Xd.negate();                       // keep the hand's own handedness
        const Zd = new THREE.Vector3().crossVectors(Xd, Yd).normalize();
        const Ai = new THREE.Matrix4().copy(A).invert();
        const Bm = new THREE.Matrix4().makeBasis(Xd.clone(), Yd.clone(), Zd.clone());
        const R = new THREE.Matrix4().multiplyMatrices(Bm, Ai);
        const wq = hand.getWorldQuaternion(new THREE.Quaternion());
        const pq = hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
        const qR = new THREE.Quaternion().setFromRotationMatrix(R);
        hand.quaternion.copy(pq.multiply(qR.multiply(wq)));
        hand.updateMatrixWorld(true);
        return Xd;
      };
      if (frame) {
        const Xd = alignHand(dir);
        if (!Xd) return r;
        // curl axis: across the knuckles; pick the sign that carries the fingertips down toward
        // the surface instead of up off it
        const probe = tipOf('middle', side);
        curlFinger(b, 'middle', side, dir, Xd.clone(), [0.30, 0, 0]);
        holder.updateMatrixWorld(true);
        const after = tipOf('middle', side);
        ax = (probe && after && after.y < probe.y) ? Xd.clone() : Xd.clone().negate();
        curlFinger(b, 'middle', side, dir, ax, [0, 0, 0]);
        holder.updateMatrixWorld(true);
      }
      for (const f of FINGERS4) curlFinger(b, f, side, dir, ax, [0, 0, 0]);
      holder.updateMatrixWorld(true);
      const tips0 = FINGERS4.map(f => tipOf(f, side)).filter(Boolean);
      const meanX = tips0.length ? tips0.reduce((a, v) => a + v.x, 0) / tips0.length : 0;
      for (const f of FINGERS4) {
        if (splay && splay[f]) { gatherFinger(f, side, splay[f], meanX); holder.updateMatrixWorld(true); }
        curlFinger(b, f, side, dir, ax, curve[f] || curve.default);
        holder.updateMatrixWorld(true);
      }
      // roll the forearm so its twist matches the hand: a big twist between the two is what
      // stretches the shirt cuff into a white patch at the wrist
      const lo = b['lowerarm' + side];
      if (lo && lo.parent) {
        const el = new THREE.Vector3().setFromMatrixPosition(lo.matrixWorld);
        const wr2 = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld);
        const axA = wr2.clone().sub(el).normalize();
        const hwq = hand.getWorldQuaternion(new THREE.Quaternion());
        const lwq = lo.getWorldQuaternion(new THREE.Quaternion());
        const proj = (v) => v.clone().sub(axA.clone().multiplyScalar(v.dot(axA))).normalize();
        const a = proj(new THREE.Vector3(1, 0, 0).applyQuaternion(lwq));
        const c = proj(new THREE.Vector3(1, 0, 0).applyQuaternion(hwq));
        let ang = a.angleTo(c);
        if (new THREE.Vector3().crossVectors(a, c).dot(axA) < 0) ang = -ang;
        const q = new THREE.Quaternion().setFromAxisAngle(axA, ang);
        const pq = lo.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
        lo.quaternion.copy(pq.multiply(q.multiply(lwq)));
        lo.updateMatrixWorld(true);
        const pq2 = hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
        hand.quaternion.copy(pq2.multiply(hwq));
        hand.updateMatrixWorld(true);
        // the rig carries its own forearm twist bone, and the sleeve is weighted to it: roll it the
        // same way or the shirt cuff stays twisted into a stretched white patch at the wrist
        const tw = b['lowerarm_twist' + side];
        if (tw && tw.parent) {
          const twq = tw.getWorldQuaternion(new THREE.Quaternion());
          const tpq = tw.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
          tw.quaternion.copy(tpq.multiply(q.clone().multiply(twq)));
          tw.updateMatrixWorld(true);
          // the twist bone carries the hand: re-seat the hand's world orientation after the roll,
          // otherwise the forearm twist silently rotates the whole hand off its target frame
          const pq4 = hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
          hand.quaternion.copy(pq4.multiply(hwq.clone()));
          hand.updateMatrixWorld(true);
        }
      }
      // the curls moved the middle tip, which nudges the measured finger axis: realign so the palm
      // is flat again, and keep the thumb anchored to the hand it is attached to
      if (frame) alignHand(dir);
      // the thumb: aim it forward and in, then solve its root joint about the curl axis until the
      // tip comes down onto the surface. Aiming alone leaves it standing up off the hand.
      if (thumbAt) {
        const j = b['thumb1' + side];
        const i1 = b['index1' + side], p1b = b['pinky1' + side], i2 = b['index2' + side];
        if (j && j.parent && i1 && p1b && i2) {
          const P = (o) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
          // the thumb lies forward along the side of the index, tip level with its middle joint
          const acU = P(i1).sub(P(p1b)).normalize();
          const T = P(i2).add(acU.multiplyScalar(0.025)).add(new THREE.Vector3(0, -0.008, 0));
          const dirV = new THREE.Vector3(...dir).normalize();
          const wq0 = j.getWorldQuaternion(new THREE.Quaternion());
          const pq0 = j.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
          const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
          const set = (a, bAng) => {
            qa.setFromAxisAngle(ax, a);
            qb.setFromAxisAngle(dirV, bAng);
            j.quaternion.copy(pq0.clone().multiply(qb.multiply(qa).multiply(wq0)));
            j.updateMatrixWorld(true);
          };
          let best = { a: 0, b: 0, d: Infinity };
          for (let i = -8; i <= 8; i++) {
            for (let k = -8; k <= 8; k++) {
              set(i * 0.11, k * 0.11);
              const p = tipOf('thumb', side);
              if (!p) continue;
              const d = p.distanceTo(T);
              if (d < best.d) best = { a: i * 0.11, b: k * 0.11, d };
            }
          }
          set(best.a, best.b);
        }
      }
      return r;
    };

    // keyboard hand: laid along the keys, fingers curved and gathered, thumb on the space bar.
    // The team's rigs carry no finger bones, so a hand there is one shape: it is placed by the
    // wrist and laid flat on the keys rather than curled onto them.
    const HAS_FINGERS = !!b['index1' + tSide];
    if (!HAS_FINGERS) {
      placeHand(b, tSide, { target: [kx, KEY_TOP + 0.030, KB_Z + 0.045], dir: [0.02 * tSgn, -0.16, -0.986], up: [0, 1, 0], elbowDrop: 0.05 });
      placeHand(b, mSide, { target: [mx, MOUSE_TOP + 0.020, mz + 0.035], dir: [0.02 * mSgn, -0.10, -0.99], up: [0, 1, 0], elbowDrop: 0.05 });
      holder.updateMatrixWorld(true);
    }
    if (HAS_FINGERS) {
      const dir = [0.02 * tSgn, -0.342, -0.940];     // the hand comes down to the keys at about 20 degrees
      const plane = KEY_TOP - 0.004 - TIP_FIX;      // marker sits above the flesh: aim it into the caps
      const D = Math.PI / 180;
      const curve = { index: [18 * D, 50 * D, 25 * D], middle: [18 * D, 50 * D, 25 * D], ring: [18 * D, 50 * D, 25 * D], pinky: [20 * D, 52 * D, 26 * D] };
      const splay = { index: -0.05, middle: -0.015, ring: -0.02, pinky: -0.06 };  // 2-3 degrees of spread
      const thumbAt = [kx + 0.062 * tSgn, plane - 0.017, KB_Z + 0.008];
      const pole = [0.16 * tSgn, 1, 0.05];
      let hi = KEY_TOP + 0.075, lo = KEY_TOP - 0.045;      // hi = wrist high (tips high), lo = low
      const lowest = () => Math.min(...FINGERS4.map(f => { const p = tipOf(f, tSide); return p ? p.y : Infinity; }));
      for (let it = 0; it < 7; it++) {
        const mid = (hi + lo) / 2;
        shapeHand(tSide, [kx, mid, KB_Z + 0.062], dir, curve, splay, thumbAt, pole, true);
        if (lowest() > plane) hi = mid; else lo = mid;
      }
      shapeHand(tSide, [kx, (hi + lo) / 2, KB_Z + 0.062], dir, curve, splay, thumbAt, pole, true);
    }

    // mouse hand: relaxed, fingers draping over the front and sides, index along the button,
    // thumb against the left side of the mouse
    if (HAS_FINGERS) {
      // the mouse hand is not solved to a fingertip: the heel of the palm rests on the desk and the
      // palm rides over the back of the mouse, so the wrist sits just above the desk and the hand
      // rises gently to the knuckles. The fingers then fall relaxed over the buttons.
      const mdir = [0.02 * mSgn, 0.34, -0.940];
      const mcurve = { index: [0.30, 0.62, 0.40], middle: [0.32, 0.64, 0.42], ring: [0.34, 0.66, 0.44], pinky: [0.36, 0.68, 0.46] };
      const msplay = { index: 0.06, middle: 0.02, ring: 0.06, pinky: 0.14 };
      const mthumb = [mx - 0.052, MOUSE_TOP - 0.014, mz + 0.030];
      shapeHand(mSide, [mx, MOUSE_TOP - 0.019, mz + 0.095], mdir, mcurve, msplay, mthumb, [0.16 * mSgn, 1, 0.05], true);
    }
    INFO.hands = INFO.hands || [];
    const hrec = { who: spec.name, keyTop: KEY_TOP, mouseTop: MOUSE_TOP, keyTips: {}, mouseTips: {} };
    for (const f of FINGERS4) { const p = tipOf(f, tSide); if (p) hrec.keyTips[f] = [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]; }
    for (const f of FINGERS4) { const p = tipOf(f, mSide); if (p) hrec.mouseTips[f] = [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]; }
    INFO.hands.push(hrec);
    {
      const P = (n) => (b[n] ? new THREE.Vector3().setFromMatrixPosition(b[n].matrixWorld) : null);
      const sd = mSide, ts = tSide;
      const sh = P('upperarm' + ts), el = P('lowerarm' + ts), wr = P('hand' + ts);
      const shR = P('upperarm' + sd), elR = P('lowerarm' + sd), wrR = P('hand' + sd);
      const f3 = (v) => v ? [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)] : null;
      hrec.arm = {
        deskTop: +DESK_TOP.toFixed(3),
        typing: { shoulder: f3(sh), elbow: f3(el), wrist: f3(wr) },
        mouse: { shoulder: f3(shR), elbow: f3(elR), wrist: f3(wrR) },
        shoulderToWristHorizontal: sh && wr ? +Math.hypot(wr.x - sh.x, wr.z - sh.z).toFixed(3) : null,
        chain: { shoulderBone: f3(P('shoulder' + ts)), upperarm: f3(P('upperarm' + ts)), lowerarm: f3(P('lowerarm' + ts)), hand: f3(P('hand' + ts)) },
      };
    }
    const _base2 = {};
    const _bn2 = ['abdomen', 'torso', 'chest', 'head', 'upperarml', 'upperarmr', 'lowerarml', 'lowerarmr', 'handl', 'handr',
      'index2l', 'middle2l', 'ring2l', 'pinky2l', 'index2r', 'middle2r', 'ring2r', 'pinky2r'];
    for (const n of _bn2) if (b[n]) _base2[n] = b[n].rotation.clone();
    const mv = movers[movers.length - 1];
    if (mv && mv.b === b) { mv.base = _base2; mv.mouseSide = mSide; }
  }

  INFO.chars.push({
    name: spec.name, model: spec.model, x: spec.x, z: spec.z,
    seatY: +(hipsRel + (spec.y || 0)).toFixed(3),
    headY: +(ext.head.y - groundY + (spec.y || 0)).toFixed(3),
    handsY: +(ext.hands[0].y - groundY + (spec.y || 0)).toFixed(3),
  });
  // ---- clip-driven body: pose it with its own animation, then place it off its own bounds ----
  // These rigs are mixamo-named (mixamorig:Hips and so on), so none of the solve above can reach
  // them; the clip does the posing, and the group is dropped until the model's lowest point sits
  // on the floor (or on Nova's platform). That keeps feet on the ground without a bone table.
  const plan = CLIP_PLAN[spec.model];
  if (plan && gltf.animations && gltf.animations.length) {
    tintClipRig(root, spec.key);
    const clip = gltf.animations.find(a => a.name === plan.main) || gltf.animations[0];
    const mixer = new THREE.AnimationMixer(root);
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    action.setEffectiveTimeScale(plan.speed || 1);
    action.time = plan.seed % Math.max(0.001, clip.duration);
    mixer.update(0);
    mixers.push(mixer);

    holder.position.set(spec.x, 0, spec.z);
    holder.rotation.y = spec.faceY;
    holder.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(root);
    holder.position.y = (spec.y || 0) - bb.min.y;
    holder.updateMatrixWorld(true);

    const mv = movers.find(m => m.name === spec.name);
    if (mv) { mv.clip = true; mv.clipName = clip.name; mv.mixer = mixer; }
    INFO.clips = INFO.clips || [];
    INFO.clips.push({ who: spec.name, model: spec.model, clip: clip.name, dur: +clip.duration.toFixed(2),
      feetY: +bb.min.y.toFixed(3), placedY: +holder.position.y.toFixed(3) });
  }

  return holder;
}


// ---------------------------------------------------------------- procedural motion
// Nothing is keyframed: breathing, typing hands, a mouse hand and slow head turns are
// driven straight off the clock, so every character moves on its own rhythm.
const _tipY = new THREE.Vector3();
const FINGERS = [['index2l', 0.0], ['middle2l', 0.55], ['ring2l', 1.1], ['pinky2l', 1.65],
                 ['index2r', 0.28], ['middle2r', 0.83], ['ring2r', 1.38], ['pinky2r', 1.93]];

// Keystroke schedule: twelve strokes on a loop, each finger with its own place in the order and
// its own gap, so the rhythm reads as typing rather than a metronome.
const PAT = [0, 2, 1, 3, 1, 0, 2, 1, 3, 2, 0, 1];
const STK = 0.235, TAP = 0.30;
// ---- per-person rhythm: every body gets its own clock, its own burst length and its own
// pauses, hashed from its name, so two people never fall into step.
function hashSeed(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function rand1(x) { const s = Math.sin(x * 12.9898) * 43758.5453; return s - Math.floor(s); }
function vnoise(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return rand1(i) * (1 - u) + rand1(i + 1) * u; }
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
// typing comes in flurries: quiet stretches, then a short burst, then quiet again
function burstAmount(t, seed) {
  const slow = vnoise(t / (3.4 + (seed % 7) * 0.55) + seed * 0.137);
  const gate = clamp01((slow - 0.50) / 0.22);
  return gate * (0.55 + 0.45 * Math.sin(t * (7.5 + (seed % 5)) + seed));
}
function typingAmount(ts, phase, i) {
  const base = ts / STK + phase;
  const k0 = Math.floor(base);
  let a = 0;
  for (let d = -2; d <= 2; d++) {
    const k = k0 + d;
    const idx = ((k % PAT.length) + PAT.length) % PAT.length;
    if (PAT[idx] !== i) continue;
    const local = (base - k) * STK;
    if (local < 0 || local > TAP) continue;
    a = Math.max(a, Math.pow(Math.sin(Math.PI * local / TAP), 0.6));
  }
  return a;
}

function animOffice(ts) {
  animSign(ts);
  for (const m of movers) {
    if (m.clip) continue;          // this body is driven by its own animation clip
    const p = m.phase, b = m.b, base = m.base;
    const seed = m.seed || 0;
    // every character runs at its own speed and phase, so no two bodies move on the same beat
    const sp = m.sp || 1, t1 = ts * sp;
    // breathing: a slow deep layer under a faster shallow one, so it never reads as a sine wave
    const breath = (Math.sin(t1 * 0.92 + p) * 0.011) + (Math.sin(t1 * 2.31 + p * 1.7) * 0.0035);
    for (const n of ['abdomen', 'torso', 'chest']) {
      if (b[n] && base[n]) b[n].rotation.x = base[n].x + breath * (n === 'chest' ? 1.5 : 0.8);
    }
    // attention: a held glance that moves in steps instead of sweeping back and forth, on this
    // person's own schedule, with a look up from the screen now and then
    const glance = Math.tanh(Math.sin(t1 * (0.085 + (seed % 13) * 0.009) + p * 3.1) * 2.2);
    const micro = Math.sin(t1 * (0.7 + (seed % 9) * 0.05) + p * 2.3) * 0.012;
    const lookUp = vnoise(t1 * 0.13 + seed * 0.71) > 0.80 ? -0.11 : 0;
    if (b.head && base.head) {
      b.head.rotation.y = base.head.y + glance * 0.16 + micro;
      b.head.rotation.x = base.head.x + Math.sin(t1 * (0.37 + (seed % 5) * 0.04) + p) * 0.020 + breath * 0.5 + lookUp;
    }
    // weight shift: slow, and the shoulders follow a little so the pose is never rigid
    if (b.abdomen && base.abdomen) {
      b.abdomen.rotation.z = base.abdomen.z + Math.sin(t1 * (0.19 + (seed % 7) * 0.013) + p) * 0.026;
      b.abdomen.rotation.y = base.abdomen.y + Math.sin(t1 * (0.12 + (seed % 5) * 0.011) + p * 1.7) * 0.030;
    }
    // the whole body settles and rises a couple of millimetres as he breathes
    if (m.holder) m.holder.position.y = m.holderY + breath * 0.06;
    if (m.kind === 'super') {
      // Nova does not type: she sits up, watches the floor, and now and then lifts a hand while
      // she talks. Her head drifts across the desks on a slow, uneven sweep with pauses in it.
      const sweep = vnoise(t1 * 0.055 + seed * 0.31) * 2 - 1;
      if (b.head && base.head) {
        b.head.rotation.y = base.head.y + sweep * 0.44;
        b.head.rotation.x = base.head.x - 0.04 + vnoise(t1 * 0.10 + seed * 0.53) * 0.07;
      }
      if (b.upperarml && base.upperarml) {
        b.upperarml.rotation.z = base.upperarml.z + Math.max(0, vnoise(t1 * 0.085 + seed * 0.7) - 0.52) * 0.55;
      }
      if (b.lowerarmr && base.lowerarmr) b.lowerarmr.rotation.x = base.lowerarmr.x + Math.sin(t1 * 0.6) * 0.012;
      continue;
    }
    // typing in flurries, on this person's own rhythm: the forearms and hands work a little on the
    // beat and settle completely still between bursts, and the hands never leave the keys
    const burst = burstAmount(t1, seed);
    m.burst = burst;
    for (const sd of ['l', 'r']) {
      const lo = b['lowerarm' + sd], hd = b['hand' + sd];
      const blo = base['lowerarm' + sd], bhd = base['hand' + sd];
      if (lo && blo) lo.rotation.x = blo.x - 0.020 * burst * (sd === 'l' ? 1 : 0.85);
      if (hd && bhd) hd.rotation.x = bhd.x + 0.028 * burst * (0.5 + 0.5 * Math.sin(t1 * (10 + (seed % 5)) + (sd === 'l' ? 0 : 1.9)));
    }
    // typing: a fixed order of keystrokes with uneven spacing, so the fingers land in a
    // believable sequence instead of all twitching on the same beat
    const mSide = m.mouseSide || 'r';
    for (let i = 0; i < FINGERS.length; i++) {
      const [n, off] = FINGERS[i];
      if (!b[n] || !base[n]) continue;
      const side = n.endsWith('l') ? 'l' : 'r';
      const tipName = n.replace('2', '4');
      const tip = b[tipName];
      let amount;
      // quiet presses: the shaped pose holds, and only the middle joint of the typing hand lifts a
      // few degrees on the keystroke beat, so the fingers stay together and the shape survives
      amount = (side === mSide) ? 0 : typingAmount(ts, p, i % 4) * 0.085;
      b[n].rotation.x = base[n].x + amount;
    }
  }
}

// ---------------------------------------------------------------- day / night clock
// one full cycle = DAY_PERIOD seconds of real time
const DAY_PERIOD = 1200;
const DAY_KEYS = [
  { t: 0.00, sky: '#080f1c', city: '#080d14', sun: 0.00, amb: 0.55, hemi: 0.45, prac: 1.00, win: 0.30, winCol: '#5f7fb8', exp: 1.05 },
  { t: 0.20, sky: '#12203a', city: '#0d131c', sun: 0.05, amb: 0.58, hemi: 0.50, prac: 0.95, win: 0.45, winCol: '#6f8fc8', exp: 1.05 },
  { t: 0.27, sky: '#c2683f', city: '#241f26', sun: 0.55, amb: 0.78, hemi: 0.75, prac: 0.55, win: 1.40, winCol: '#ffb277', exp: 1.08 },
  { t: 0.35, sky: '#9dc3ea', city: '#4a5563', sun: 1.70, amb: 1.05, hemi: 1.00, prac: 0.18, win: 3.20, winCol: '#cfe2ff', exp: 1.12 },
  { t: 0.50, sky: '#d3e7fb', city: '#7b8794', sun: 2.30, amb: 1.25, hemi: 1.15, prac: 0.00, win: 4.20, winCol: '#eaf4ff', exp: 1.15 },
  { t: 0.65, sky: '#a9c6e2', city: '#5c6674', sun: 1.60, amb: 1.05, hemi: 1.00, prac: 0.20, win: 2.80, winCol: '#d6e6ff', exp: 1.12 },
  { t: 0.73, sky: '#dd7f3c', city: '#332b30', sun: 0.65, amb: 0.82, hemi: 0.78, prac: 0.62, win: 1.60, winCol: '#ffa96b', exp: 1.08 },
  { t: 0.82, sky: '#1e2a48', city: '#131a26', sun: 0.10, amb: 0.62, hemi: 0.55, prac: 0.92, win: 0.60, winCol: '#6a86bd', exp: 1.06 },
  { t: 1.00, sky: '#080f1c', city: '#080d14', sun: 0.00, amb: 0.55, hemi: 0.45, prac: 1.00, win: 0.30, winCol: '#5f7fb8', exp: 1.05 },
];
const _cA = new THREE.Color(), _cB = new THREE.Color();
function applyDay(t) {
  const tt = ((t % 1) + 1) % 1;
  let a = DAY_KEYS[0], b = DAY_KEYS[DAY_KEYS.length - 1];
  for (let i = 0; i < DAY_KEYS.length - 1; i++) {
    if (tt >= DAY_KEYS[i].t && tt <= DAY_KEYS[i + 1].t) { a = DAY_KEYS[i]; b = DAY_KEYS[i + 1]; break; }
  }
  const span = Math.max(1e-6, b.t - a.t);
  const k = Math.min(1, Math.max(0, (tt - a.t) / span));
  const mix = (x, y) => x + (y - x) * k;
  skyMat.color.copy(_cA.set(a.sky).lerp(_cB.set(b.sky), k));
  cityMat.color.copy(_cA.set(a.city).lerp(_cB.set(b.city), k));
  key.intensity = mix(a.sun, b.sun);
  ambient.intensity = mix(a.amb, b.amb) * 1.22;
  hemi.intensity = mix(a.hemi, b.hemi) * 1.30;
  const prac = mix(a.prac, b.prac);
  for (const p of practicals) p.light.intensity = p.base * prac;
  const cf = ceilingFactor;
  for (const c of ceilLights) c.light.intensity = c.base * prac * cf;
  signLight.intensity = 0.55 + 1.15 * prac;
  signMat.opacity = 0.86 + 0.14 * prac;
  for (const g of ceilGlows) g.mat.color.copy(g.base).multiplyScalar((0.10 + 0.90 * cf) * (0.45 + 0.55 * prac));
  winLight.intensity = mix(a.win, b.win);
  winLight.color.copy(_cA.set(a.winCol).lerp(_cB.set(b.winCol), k));
  renderer.toneMappingExposure = mix(a.exp, b.exp);
  // RGB towers cycle hue; rgbPhase advances with the live clock
  for (const tw of towers) {
    const h = (rgbPhase + tw.phase) % 1;
    const c = new THREE.Color().setHSL(h, 0.95, 0.55);
    for (const m of tw.mats) m.emissive.copy(c);
    if (tw.spill) for (const m of tw.spill) m.color.copy(c);
    tw.light.color.copy(c);
  }
  // the city windows glow only at night
  const night = 1 - Math.min(1, Math.max(0, (mix(a.sun, b.sun)) / 1.6));
  cityMat.color.multiplyScalar(1);
  cityMat.opacity = 1;
  cityTex.needsUpdate = false;
  skyMat.needsUpdate = false;
  return night;
}
let rgbPhase = params.get('rgb') !== null ? parseFloat(params.get('rgb')) : 0.0;
let dayT = params.get('t') !== null ? parseFloat(params.get('t')) : 0.86;
if (params.get('ceil') !== null) ceilingFactor = Math.min(1, Math.max(0, parseFloat(params.get('ceil'))));
applyDay(dayT);
window.__OFFICE_DAY = {
  get t() { return dayT; }, set(t) { dayT = t; applyDay(t); },
  periodSeconds: DAY_PERIOD,
  apply: applyDay,
  get ceiling() { return ceilingFactor; },
  setCeiling(v) { ceilingFactor = Math.min(1, Math.max(0, v)); applyDay(dayT); return ceilingFactor; },
};

// ---------------------------------------------------------------- camera rigs
const RIGS = {
  wide: { pos: [0, 3.55, 8.5], target: [0, 0.95, -1.5], fov: 64 },
  desk: { pos: [1.18, 1.34, 3.12], target: [-0.12, 1.04, 1.02], fov: 43 },
  hands: { pos: [1.30, 1.16, 1.72], target: [0.0, 0.80, 1.66], fov: 34 },
  supervisor: { pos: [1.30, 2.30, -2.40], target: [-0.15, 1.56, -4.95], fov: 42 },
  novaback: { pos: [1.55, 2.30, -5.55], target: [0.0, 1.30, -3.80], fov: 50 },
  wall: { pos: [0.0, 1.75, -0.60], target: [0.0, 2.35, -6.0], fov: 46 },
  sign: { pos: [0.0, 2.36, -2.35], target: [0.0, 2.36, -6.0], fov: 40 },
  reverse: { pos: [0.3, 2.05, -5.90], target: [0.0, 0.72, 2.2], fov: 68 },
  top: { pos: [0.2, 5.0, 6.0], target: [0, 0.7, -1.6], fov: 50 },
  wideB: { pos: [7.15, 1.66, 5.05], target: [-1.45, 0.98, -1.55], fov: 47 },
  tower: { pos: [1.98, 1.20, 2.34], target: [0.94, 0.95, 1.20], fov: 34 },
  door: { pos: [0.0, 1.62, 11.0], target: [0.0, 1.35, 4.0], fov: 44 },
  wideC: { pos: [-7.2, 1.9, 5.4], target: [1.4, 1.05, -1.9], fov: 48 },
  wideD: { pos: [3.4, 1.85, 6.05], target: [-0.6, 1.10, -2.2], fov: 52 },
};
const rig = RIGS[ANGLE] || RIGS.wide;
camera.fov = rig.fov;   // portrait: keep the framing the room was designed for
camera.position.set(...rig.pos);
camera.lookAt(new THREE.Vector3(...rig.target));
camera.updateProjectionMatrix();


// ---------------------------------------------------------------- camera control: orbit + walk
// Two modes over the same limits: the camera never goes under the floor, through a wall,
// outside the shell or into a desk. Orbit damps toward a target framing; walk moves the
// camera itself at eye height with per-axis collision so it slides along obstacles.
const OBST = [];
for (const wkr of WORKERS) OBST.push({ x: wkr.x, z: wkr.z, hx: 0.9, hz: 0.575, top: DESK_TOP + 0.025 });
OBST.push({ x: 0, z: SUP_Z + 0.9, hx: 1.65, hz: 0.625, top: PLAT.h + 0.81 });
OBST.push({ x: 0, z: PLAT.z, hx: PLAT.w / 2, hz: PLAT.d / 2, top: PLAT.h, solid: true });

const THIRD = { dist: 3.6, pitch: 0.18 };

const LIM = {
  x: ROOM.w / 2 - 0.6, z: ROOM.d / 2 - 0.6,
  yMin: 0.5, yMax: ROOM.h - 0.35,
  phiMin: 0.20, phiMax: 1.40,
  distMin: 2.4, distMax: 19,
  eye: 1.62,
};

const cam = {
  mode: 'orbit',
  tgt: new THREE.Vector3(), cTgt: new THREE.Vector3(),
  th: 0, ph: 0, ds: 0, cTh: 0, cPh: 0, cDs: 0,
  fov: 55, cFov: 55,
  walk: { p: new THREE.Vector3(0, 0, 3.4), yaw: 0, pitch: 0.18, dist: 3.6, cYaw: 0, cPitch: 0.18, cDist: 3.6, heroYaw: Math.PI, orbitHold: 0, follow: true },
  keys: Object.create(null),
  stick: { x: 0, y: 0 },
};

function orbitParams(pos, target) {
  const d = new THREE.Vector3().subVectors(pos, target);
  const len = Math.max(0.001, d.length());
  return {
    th: Math.atan2(d.x, d.z),
    ph: Math.max(LIM.phiMin, Math.min(LIM.phiMax, Math.acos(Math.max(-1, Math.min(1, d.y / len))))),
    ds: Math.max(LIM.distMin, Math.min(LIM.distMax, len)),
  };
}

function insideObstacle(x, z, y, pad) {
  for (const o of OBST) {
    if (Math.abs(x - o.x) < o.hx + pad && Math.abs(z - o.z) < o.hz + pad && y < o.top + 0.15) return o;
  }
  return null;
}

function clampOrbitPos(p) {
  p.x = Math.max(-LIM.x, Math.min(LIM.x, p.x));
  p.z = Math.max(-LIM.z, Math.min(LIM.z, p.z));
  p.y = Math.max(LIM.yMin, Math.min(LIM.yMax, p.y));
  const o = insideObstacle(p.x, p.z, p.y, 0.25);
  if (o) p.y = Math.max(p.y, o.top + 0.30);
  return p;
}

function setView(name, snap) {
  const rig = RIGS[name] || RIGS.wide;
  const pos = new THREE.Vector3(...rig.pos), tgt = new THREE.Vector3(...rig.target);
  const op = orbitParams(pos, tgt);
  cam.mode = 'orbit';
  cam.tgt.copy(tgt); cam.th = op.th; cam.ph = op.ph; cam.ds = op.ds; cam.fov = rig.fov;
  if (snap) { cam.cTgt.copy(tgt); cam.cTh = op.th; cam.cPh = op.ph; cam.cDs = op.ds; cam.cFov = rig.fov; }
  window.__CAM_STATE = { mode: 'orbit', view: name };
  if (window.__camHud) window.__camHud();
}

function enterWalk(fromView) {
  // third person: the manager stands in the room, the camera sits behind and above them
  const H = window.__HERO;
  const p = H ? H.pos() : null;
  if (p) { p.set(0, p.y, 3.4); H.rig.yaw = Math.PI; H.rig.speed = 0; }
  cam.walk.p.set(0, 0, 3.4);
  cam.walk.heroYaw = Math.PI;
  cam.walk.yaw = cam.walk.heroYaw - Math.PI;
  cam.walk.pitch = THIRD.pitch;
  cam.walk.dist = THIRD.dist;
  cam.walk.cYaw = cam.walk.yaw; cam.walk.cPitch = cam.walk.pitch; cam.walk.cDist = THIRD.dist;
  cam.walk.orbitHold = 0;
  cam.mode = 'walk';
  window.__CAM_STATE = { mode: 'walk' };
  if (window.__camHud) window.__camHud();
}

function toggleWalk() {
  if (cam.mode === 'walk') setView(window.__CAM_LAST_VIEW || 'wide', false);
  else { window.__CAM_LAST_VIEW = (window.__CAM_STATE && window.__CAM_STATE.view) || 'wide'; enterWalk(window.__CAM_LAST_VIEW); }
}


// test hook: step the walker without a browser frame loop and report where the feet actually are
window.__GAIT_TEST = (steps = 60, dt = 1 / 60, speed = 1.6) => {
  const r = heroRig; if (!r) return null;
  const out = [];
  r.speed = speed; r.moving = 1;
  for (let i = 0; i < steps; i++) {
    r.group.position.x += Math.sin(r.yaw) * speed * dt;   // travel is the way the body faces
    r.group.position.z += Math.cos(r.yaw) * speed * dt;
    heroStep(dt);
    r.group.updateMatrixWorld(true);
    const fl = r.b.footl, fr = r.b.footr;
    const pl = fl ? new THREE.Vector3().setFromMatrixPosition(fl.matrixWorld) : null;
    const pr = fr ? new THREE.Vector3().setFromMatrixPosition(fr.matrixWorld) : null;
    out.push({ i, z: +r.group.position.z.toFixed(3), lz: pl ? +pl.z.toFixed(3) : null, ly: pl ? +pl.y.toFixed(3) : null,
      rz: pr ? +pr.z.toFixed(3) : null, ry: pr ? +pr.y.toFixed(3) : null, phase: +r.phase.toFixed(2) });
  }
  return out;
};

window.__CAM = { setView, toggleWalk, setStick: (x, y) => { cam.stick.x = x; cam.stick.y = y; }, mode: () => cam.mode, setFollow: (v) => { cam.walk.follow = !!v; return cam.walk.follow; }, follow: () => cam.walk.follow, hero: () => (window.__HERO ? { x: +window.__HERO.pos().x.toFixed(2), z: +window.__HERO.pos().z.toFixed(2), yaw: +window.__HERO.rig.yaw.toFixed(2), speed: +window.__HERO.rig.speed.toFixed(2) } : null), state: () => ({ x: cam.walk.p.x, y: cam.walk.p.y, z: cam.walk.p.z, yaw: cam.walk.yaw, pitch: cam.walk.pitch, mode: cam.mode }) };

// ---- input
const canvasEl = renderer.domElement;
const ptrs = new Map();
let dragBtn = -1, lastX = 0, lastY = 0, pinch0 = 0, pinchDs = 0;

function isUI(t) {
  return !t || t !== canvasEl;   // anything on a panel, the keys page or the bar is not the scene
}

canvasEl.addEventListener('contextmenu', e => e.preventDefault());

canvasEl.addEventListener('pointerdown', e => {
  canvasEl.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  dragBtn = e.button;
  lastX = e.clientX; lastY = e.clientY;
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
    pinchDs = cam.ds;
  }
});

canvasEl.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  const prev = ptrs.get(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  const dx = e.clientX - prev.x, dy = e.clientY - prev.y;

  if (ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch0 > 0) cam.ds = Math.max(LIM.distMin, Math.min(LIM.distMax, cam.ds * (pinch0 / Math.max(1, d))));
    pinch0 = d;
    if (cam.mode === 'orbit') {   // two fingers also pan the target
      cam.tgt.x -= dx * 0.006 * (cam.ds / 6);
      cam.tgt.z -= dy * 0.006 * (cam.ds / 6);
      cam.tgt.x = Math.max(-5.5, Math.min(5.5, cam.tgt.x));
      cam.tgt.z = Math.max(-4.6, Math.min(4.4, cam.tgt.z));
    }
    return;
  }

  if (cam.mode === 'orbit') {
    if (dragBtn === 2 || e.shiftKey) {          // pan
      cam.tgt.x -= dx * 0.0035 * (cam.ds / 6);
      cam.tgt.z -= dy * 0.0035 * (cam.ds / 6);
      cam.tgt.x = Math.max(-5.5, Math.min(5.5, cam.tgt.x));
      cam.tgt.z = Math.max(-4.6, Math.min(4.4, cam.tgt.z));
    } else {                                    // orbit
      cam.th -= dx * 0.0055;
      cam.ph = Math.max(LIM.phiMin, Math.min(LIM.phiMax, cam.ph - dy * 0.0045));
    }
  } else {
    // third person: dragging orbits the camera around the manager, the body stays put
    cam.walk.yaw -= dx * 0.0050;
    cam.walk.pitch = Math.max(-0.20, Math.min(1.05, cam.walk.pitch + dy * 0.0040));
    cam.walk.orbitHold = 2.5;
  }
});

function endPtr(e) {
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch0 = 0;
  if (ptrs.size === 0) dragBtn = -1;
}
canvasEl.addEventListener('pointerup', endPtr);
canvasEl.addEventListener('pointercancel', endPtr);

canvasEl.addEventListener('wheel', e => {
  e.preventDefault();
  const k = Math.exp(Math.max(-1, Math.min(1, e.deltaY / 500)));
  if (cam.mode === 'walk') cam.walk.dist = Math.max(1.6, Math.min(8, cam.walk.dist * k));
  else cam.ds = Math.max(LIM.distMin, Math.min(LIM.distMax, cam.ds * k));
}, { passive: false });

addEventListener('keydown', e => {
  if (e.target && /input|textarea/i.test(e.target.tagName)) return;
  cam.keys[e.key.toLowerCase()] = true;
  if (cam.mode === 'walk' && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
});
addEventListener('keyup', e => { cam.keys[e.key.toLowerCase()] = false; });

function walkStep(dt) {
  const k = cam.keys;
  let f = (k['w'] || k['arrowup'] ? 1 : 0) - (k['s'] || k['arrowdown'] ? 1 : 0);
  let r = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
  f += -cam.stick.y; r += cam.stick.x;
  const len = Math.hypot(f, r);
  if (len > 1) { f /= len; r /= len; }
  const run = (k['shift'] ? 1.65 : 1);
  const step = 2.3 * run * dt * Math.min(1, len || 0);
  const sin = Math.sin(cam.walk.cYaw), cos = Math.cos(cam.walk.cYaw);
  const dx = (-sin * f + cos * r) * step;
  const dz = (-cos * f - sin * r) * step;
  const p = cam.walk.p;
  const pad = 0.34;
  let moved = false;
  const nx = p.x + dx;
  if (Math.abs(nx) < LIM.x && !insideObstacle(nx, p.z, 1.0, pad)) { p.x = nx; moved = moved || Math.abs(dx) > 1e-5; }
  const nz = p.z + dz;
  if (Math.abs(nz) < LIM.z && !insideObstacle(p.x, nz, 1.0, pad)) { p.z = nz; moved = moved || Math.abs(dz) > 1e-5; }
  // heading: the body turns toward the direction it is travelling
  const spd = Math.hypot(dx, dz) / Math.max(1e-4, dt);
  const H = window.__HERO;
  if (H) {
    H.pos().x = p.x; H.pos().z = p.z;
    if (moved && len > 0.05) {
      const want = Math.atan2(dx, dz);
      let d = want - H.rig.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      H.rig.yaw += d * (1 - Math.exp(-12 * dt));
    }
    H.rig.speed = moved ? spd : 0;
    // camera falls in behind while walking, unless he has just swung it himself
    if (moved && cam.walk.orbitHold <= 0 && cam.walk.follow) {
      let target = H.rig.yaw - Math.PI;
      let d = target - cam.walk.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      cam.walk.yaw += d * (1 - Math.exp(-1.6 * dt));
    }
  }
}

function camUpdate(dt) {
  const k = 1 - Math.exp(-10 * Math.min(0.1, dt));
  if (cam.mode === 'orbit') {
    cam.cTh += (cam.th - cam.cTh) * k;
    cam.cPh += (cam.ph - cam.cPh) * k;
    cam.cDs += (cam.ds - cam.cDs) * k;
    cam.cTgt.lerp(cam.tgt, k);
    cam.cFov += (cam.fov - cam.cFov) * k;
    const sp = Math.sin(cam.cPh), cp = Math.cos(cam.cPh);
    const pos = new THREE.Vector3(
      cam.cTgt.x + cam.cDs * sp * Math.sin(cam.cTh),
      cam.cTgt.y + cam.cDs * cp,
      cam.cTgt.z + cam.cDs * sp * Math.cos(cam.cTh)
    );
    clampOrbitPos(pos);
    camera.position.copy(pos);
    camera.lookAt(cam.cTgt);
    if (Math.abs(camera.fov - cam.cFov) > 0.01) { camera.fov = cam.cFov; camera.updateProjectionMatrix(); }
  } else {
    if (cam.walk.orbitHold > 0) cam.walk.orbitHold -= dt;
    walkStep(dt);
    heroStep(dt);
    const kk = 1 - Math.exp(-14 * Math.min(0.1, dt));
    cam.walk.cYaw += (cam.walk.yaw - cam.walk.cYaw) * kk;
    cam.walk.cPitch += (cam.walk.pitch - cam.walk.cPitch) * kk;
    cam.walk.cDist += (cam.walk.dist - cam.walk.cDist) * kk;
    const tgt = new THREE.Vector3(cam.walk.p.x, 1.22, cam.walk.p.z);
    const cp = Math.cos(cam.walk.cPitch), sp = Math.sin(cam.walk.cPitch);
    const pos = new THREE.Vector3(
      tgt.x + Math.sin(cam.walk.cYaw) * cp * cam.walk.cDist,
      tgt.y + sp * cam.walk.cDist,
      tgt.z + Math.cos(cam.walk.cYaw) * cp * cam.walk.cDist
    );
    pos.x = Math.max(-LIM.x, Math.min(LIM.x, pos.x));
    pos.z = Math.max(-LIM.z, Math.min(LIM.z, pos.z));
    pos.y = Math.max(0.75, Math.min(LIM.yMax, pos.y));
    camera.position.copy(pos);
    camera.lookAt(tgt);
    if (Math.abs(camera.fov - 58) > 0.01) { camera.fov = 58; camera.updateProjectionMatrix(); }
  }
}

// start on the view the URL asked for
setView(ANGLE in RIGS ? ANGLE : 'wide', true);
window.__CAM_LAST_VIEW = ANGLE in RIGS ? ANGLE : 'wide';

// ---------------------------------------------------------------- post
composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(WIDTH, HEIGHT), SMALL ? 0.10 : 0.15, 0.42, 1.12));
layout();
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- app hooks
if (params.get('door') !== null && window.__doorOpen) window.__doorOpen(parseFloat(params.get('door')) || 0);
window.__cine = (t, px, py, pz, tx, ty, tz, fov, door) => {
  if (window.__doorOpen) window.__doorOpen(door);
  camera.position.set(px, py, pz);
  camera.lookAt(new THREE.Vector3(tx, ty, tz));
  if (fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  animOffice(t);
  composer.render();
};
window.__OFFICE = { scene, camera, renderer, composer, THREE, desks: [], pickables: [],
  quality: QUALITY, level: Q, setQuality: null };
window.__OFFICE.screen = { set: setScreen, stream: streamScreen, append: appendScreen, states: SCREENS, tick: tickScreens, board: drawBoard };
window.__OFFICE.setCeiling = v => window.__OFFICE_DAY.setCeiling(v);
window.__OFFICE.anim = animOffice;
window.__OFFICE.hands = () => movers.map(m => {
  const o = { name: m.name, model: m.model, kind: m.kind, keyY: m.keyY, mouse: m.mouse };
  const V3 = THREE.Vector3, Q = THREE.Quaternion;
  for (const n of ['handl', 'handr']) {
    const bone = m.b[n];
    if (!bone) continue;
    const v = new V3().setFromMatrixPosition(bone.matrixWorld);
    const q = bone.getWorldQuaternion(new Q());
    // hand bone local axes in world: +Y runs along the fingers, +Z is the back of the hand
    const along = new V3(0, 1, 0).applyQuaternion(q);
    const back = new V3(0, 0, 1).applyQuaternion(q);
    const side = new V3(1, 0, 0).applyQuaternion(q);
    o[n] = { p: [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)],
      palmDown: +back.y.toFixed(3), alongDown: +along.y.toFixed(3), sideDown: +side.y.toFixed(3) };
  }
  const tips = {};
  for (const f of ['index4l', 'middle4l', 'ring4l', 'pinky4l', 'thumb3l', 'index4r', 'middle4r', 'ring4r', 'pinky4r', 'thumb3r']) {
    const t = m.b[f];
    if (!t) continue;
    const v = new V3().setFromMatrixPosition(t.matrixWorld);
    tips[f] = [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
  }
  o.tips = tips;
  const chain = {};
  for (const n of ['upperarml','lowerarml','handl','upperarmr','lowerarmr','handr']) {
    if (!m.b[n]) continue;
    const v = new V3().setFromMatrixPosition(m.b[n].matrixWorld);
    chain[n] = [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
  }
  o.chain = chain; o.mouseSide = m.mouseSide;
  return o;
});
window.__OFFICE.chars = () => movers.map(m => ({
  name: m.name, model: m.model, kind: m.kind,
  bones: m.b || {},
  hands: (window.__INFO.hands || []).filter(h => h.who === m.name).length,
  legs: (window.__INFO.legs || []).filter(l => l.who === m.name).length,
}));
window.__OFFICE.legs = () => movers.filter(m => m.keyY != null).map(m => {
  const b = m.b, P = k => (b[k] ? b[k].getWorldPosition(new THREE.Vector3()) : null);
  const r3 = v => (v ? [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)] : null);
  const o = { name: m.name };
  for (const sd of ['l', 'r']) {
    o[sd] = { hip: r3(P('upperleg' + sd)), knee: r3(P('lowerleg' + sd)), ankle: r3(P('foot' + sd)), toe: r3(P('foot' + sd + '_end')) };
  }
  return o;
});
window.__OFFICE.clearance = () => movers.filter(m => m.keyY != null).map(m => {
  const rows = [];
  for (const f of FINGERS) {
    const tip = m.b[f[0].replace('2', '4')];
    if (!tip) continue;
    const y = new THREE.Vector3().setFromMatrixPosition(tip.matrixWorld).y;
    rows.push([f[0], +(y - m.keyY).toFixed(4)]);
  }
  return rows;
});
window.__OFFICE.fingers = () => Object.keys(movers[0].b).filter(n => /index|middle|ring|thumb|pinky/.test(n));
window.__OFFICE.getCeiling = () => window.__OFFICE_DAY.ceiling;

function registerDesk(name, x, z, w, d) {
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(w, 1.4, d),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hit.position.set(x, 0.7, z);
  hit.userData.desk = name;
  scene.add(hit);
  window.__OFFICE.pickables.push(hit);
}


// ---------------------------------------------------------------- the manager (third person body)
// A generic suited figure, not a likeness. The camera block owns where it stands and which way
// it faces; this block owns the body and its walk cycle, which only runs while it is moving.
let heroRig = null;
// the walking manager is out of the cast: no third figure in the room
const HERO_ENABLED = false;
async function makeHero() {
  if (!HERO_ENABLED) return;
  const gltf = await load('models/James.glb');
  const root = gltf.scene;
  root.traverse(o => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      if (o.material) o.material.envMapIntensity = 0.5; }
  });
  root.updateMatrixWorld(true);
  const b0 = new THREE.Box3().setFromObject(root);
  root.scale.multiplyScalar(1.80 / (b0.max.y - b0.min.y));
  const b = standPose(root);
  const ext = boneExtents(root);
  const feetMin = Math.min(...ext.feet.map(v => v.y));
  const groundY = feetMin - 0.045;
  const group = new THREE.Group();
  group.add(root);
  group.position.set(0, -groundY, 3.4);
  group.rotation.y = Math.PI;
  scene.add(group);
  const SW = ['upperlegl', 'upperlegr', 'lowerlegl', 'lowerlegr', 'upperarml', 'upperarmr',
    'lowerarml', 'lowerarmr', 'abdomen', 'chest', 'head'];
  const base = {};
  for (const n of SW) if (b[n]) base[n] = b[n].rotation.clone();
  heroRig = { group, root, b, base, baseY: -groundY, phase: 0, moving: 0, yaw: Math.PI, speed: 0 };
  window.__HERO = { group, rig: heroRig, pos: () => group.position, yaw: () => heroRig.yaw };
}

// A hand-built gait, since the local library has no walk cycle: the feet are planted in world
// space and the legs are solved to them, so nothing skates. Stride length sets the cadence, the
// hips and shoulders counter-rotate, the heel lands before the toe, and the arms swing with the legs.
const GAIT = { stride: 0.78, lift: 0.085, duty: 0.62, width: 0.11 };
function heroStep(dt) {
  const r = heroRig; if (!r) return;
  const b = r.b, base = r.base;
  r.moving += (r.speed > 0.05 ? 1 : 0) - r.moving;
  const amp = Math.max(0, Math.min(1, r.moving));
  const speed = Math.max(0, r.speed);
  // cadence follows the stride: a step every GAIT.stride metres, so a faster walk takes faster steps
  const stepRate = (speed / GAIT.stride) * Math.PI;
  r.phase += dt * stepRate * (amp > 0.02 ? 1 : 0);
  r.group.rotation.y = r.yaw;
  r.group.updateMatrixWorld(true);
  const yaw = r.yaw, sy = Math.sin(yaw), cy = Math.cos(yaw);
  // local -> world (forward is +z in the model, the group turns it to yaw)
  const toWorld = (lx, ly, lz) => [r.group.position.x + lx * cy + lz * sy, r.group.position.y + ly, r.group.position.z - lx * sy + lz * cy];
  if (amp < 0.02) {                       // standing: settle back into the rest pose
    for (const n in base) if (b[n]) b[n].rotation.copy(base[n]);
    r.group.position.y = r.baseY;
    r.foot = null;
    return;
  }
  if (!r.foot) r.foot = { l: { z: GAIT.stride * 0.5, planted: true }, r: { z: -GAIT.stride * 0.5, planted: true } };
  const half = GAIT.stride * 0.5;
  for (const side of ['l', 'r']) {
    const f = r.foot[side];
    if (f.planted) {
      f.z -= speed * dt;                  // the body passes over the planted foot
      if (f.z <= -half) { f.planted = false; f.lift = 0; }
    } else {
      f.lift += dt * (speed / Math.max(0.25, GAIT.stride * 0.40));   // swing takes 40% of the cycle
      const p = Math.min(1, f.lift);
      f.z = -half + GAIT.stride * p;      // swing forward over the ground
      if (p >= 1) { f.planted = true; f.z = half; }
    }
    const liftY = f.planted ? 0 : Math.sin(Math.min(1, f.lift) * Math.PI) * GAIT.lift;
    const off = side === 'l' ? -GAIT.width : GAIT.width;
    const ankleY = r.baseY + 0.075 + liftY;
    const _tgt = toWorld(off, ankleY - r.baseY, f.z);
    (r.tgt = r.tgt || {})[side] = _tgt;
    placeLeg(b, side, _tgt, {
      pole: [0, 0, 1],
      pitch: f.planted ? Math.max(-0.35, Math.min(0.30, -f.z * 0.5)) : -0.15 + Math.min(1, f.lift) * 0.3,
    });
  }
  // hips and shoulders counter-rotate, the pelvis dips at each contact
  const s = Math.sin(r.phase), c = Math.cos(r.phase);
  if (b.abdomen && base.abdomen) b.abdomen.rotation.y = base.abdomen.y + s * 0.09 * amp;
  if (b.chest && base.chest) b.chest.rotation.y = base.chest.y - s * 0.12 * amp;
  if (b.head && base.head) b.head.rotation.y = base.head.y + s * 0.05 * amp;
  // arms swing opposite the legs, elbow leading
  if (b.upperarml && base.upperarml) b.upperarml.rotation.x = base.upperarml.x - s * 0.55 * amp;
  if (b.upperarmr && base.upperarmr) b.upperarmr.rotation.x = base.upperarmr.x + s * 0.55 * amp;
  if (b.lowerarml && base.lowerarml) b.lowerarml.rotation.x = base.lowerarml.x - (0.18 + Math.max(0, -s) * 0.35) * amp;
  if (b.lowerarmr && base.lowerarmr) b.lowerarmr.rotation.x = base.lowerarmr.x - (0.18 + Math.max(0, s) * 0.35) * amp;
  r.group.position.y = r.baseY + (0.5 - Math.abs(c)) * 0.022 * amp;
}

// ---------------------------------------------------------------- run
(async () => {
  for (const spec of charSpecs) {
    try { await placeCharacter(spec); }
    catch (e) { INFO.errors.push(`${spec.model}: ${e.message} :: ${(e.stack||'').split('\n').slice(0,4).join(' | ')}`); }
  }
  try { await makeHero(); } catch (e) { INFO.errors.push('hero: ' + e.message); }
  // the mouse goes where the mouse hand actually ended up, so every rig holds it rather than
  // reaching for a spot picked before the pose existed
  for (const m of movers) {
    if (m.kind === 'super' || !m.mouseSide) continue;
    const rig = mouseRigs.find(r => r.name === m.name)
      || mouseRigs.find(r => String(r.name).toLowerCase() === String(m.name).toLowerCase());
    if (!rig) continue;
    const w = new THREE.Vector3().setFromMatrixPosition(m.b['hand' + m.mouseSide].matrixWorld);
    rig.mesh.position.set(w.x - 0.035, DESK_TOP, w.z - 0.085);
    m.mouse.x = +rig.mesh.position.x.toFixed(3); m.mouse.z = +rig.mesh.position.z.toFixed(3);
  }
  for (const wkr of WORKERS) registerDesk(wkr.key, wkr.x, wkr.z + 0.4, 2.0, 2.0);
  registerDesk('nova', 0, SUP_Z + 1.0, 4.0, 2.6);
  if (SMALL) {
    // phone budget: keep the key, the window and one ceiling trough, drop the rest
    for (const p of practicals.slice(2)) scene.remove(p.light);
    for (const c of ceilLights.slice(1)) scene.remove(c.light);
    for (const tw of towers) if (tw.light) scene.remove(tw.light);
  }
  renderer.compile(scene, camera);
  if (params.get('anim') !== null) {
    animOffice(parseFloat(params.get('anim')) || 0);
    for (const mx of mixers) mx.update(parseFloat(params.get('anim')) || 0);
  }
  composer.render();
  // film renders: the room and the furniture never move, so the shadow maps are computed once
  if (params.get('cine') === '1' && params.get('shadows') !== 'on') renderer.shadowMap.autoUpdate = false;
  await new Promise(r => requestAnimationFrame(r));
  composer.render();
  window.__READY = true;
  if (window.__fatalHide) window.__fatalHide();
  // the QUALITY button cycles the level and reloads, because antialias and
  // preserveDrawingBuffer are fixed when the WebGL context is created
  window.__OFFICE.setQuality = (next) => {
    if (!LEVELS[next]) return;
    localStorage.setItem('nova.quality', next);
    location.reload();
  };
  setScreenRate(Q.screenMs);

  // the room runs on its own: the loop is only skipped for a still render (?anim=<phase>)
  const STILL = (params.get('anim') !== null || params.get('cine') === '1') && params.get('live') !== '1';
  if (!STILL) {
    let last = performance.now();
    let lastRender = 0;
    let elapsed = parseFloat(params.get('anim')) || 0;
    const MIN_MS = Q.cap ? 1000 / Q.cap : 0;
    const loop = (now) => {
      const t = now || performance.now();
      // lite: draw at a capped rate. The clock still runs on real time, so the room moves at the
      // same speed, it just paints fewer frames.
      if (MIN_MS && t - lastRender < MIN_MS - 1) { requestAnimationFrame(loop); return; }
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t; lastRender = t;
      dayT = (dayT + dt / DAY_PERIOD) % 1;
      rgbPhase = (rgbPhase + dt / 14) % 1;
      elapsed += dt;
      applyDay(dayT);
      animOffice(elapsed);
      for (const mx of mixers) mx.update(dt);
      camUpdate(dt);
      tickScreens(dt * 1000);
      const _bd = SCREENS.wall || {};
      drawBoard(boardRows(), { queue: _bd.queue || 0, files: _bd.files || 0 });
      composer.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
})().catch(e => {
  INFO.errors.push(String((e && e.stack) || e));
  window.__READY = true;
});
