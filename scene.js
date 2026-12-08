import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { seatPose, supervisorPose, standPose, boneExtents } from './charpose.js';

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
const renderer = new THREE.WebGLRenderer({ antialias: !SMALL && !CINE, preserveDrawingBuffer: true });
renderer.setPixelRatio(SMALL ? Math.min(window.devicePixelRatio || 1, 1.25) : 1);
renderer.setSize(WIDTH, HEIGHT);
renderer.shadowMap.enabled = !SMALL;
renderer.shadowMap.type = THREE.PCFShadowMap;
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

const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), mat(0x0d1015, 0.95, 0.08));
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
  return g;
}

function makeChair() {
  const g = new THREE.Group();
  const seatY = 0.45;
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
  g.add(box(0.055, 0.34, 0.055, darkMetal, 0, 0.23, 0));
  g.add(box(0.5, 0.07, 0.48, chairMat, 0, seatY, 0, 0.03));
  g.add(box(0.5, 0.012, 0.48, goldMat, 0, seatY - 0.04, 0));
  const back = box(0.42, 0.46, 0.06, chairMat, 0, seatY + 0.27, -0.235, 0.03);
  back.rotation.x = 0.1;
  g.add(back);
  g.add(box(0.37, 0.01, 0.018, goldMat, 0, seatY + 0.49, -0.21));
  for (const s of [-1, 1]) {
    g.add(box(0.045, 0.025, 0.28, darkMetal, s * 0.265, seatY + 0.23, 0.02));
    g.add(box(0.03, 0.19, 0.03, darkMetal, s * 0.265, seatY + 0.14, -0.02));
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
  g.add(box(0.42, 0.014, 0.135, mat(0x11141a, 0.6, 0.25), 0, 0.007, 0, 0.005));
  const keyTex = canvasTexture(256, 96, (ctx, w, h) => {
    ctx.fillStyle = '#11141a'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 15; x++) {
      ctx.fillStyle = '#20252e';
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
const SCREEN = {
  gemini: { title: 'GEMINI', accent: '#6f9dff', kind: 'code', subtitle: 'agent 01 · 14:22' },
  grok: { title: 'GROK', accent: '#dfe4ec', kind: 'chat', subtitle: 'agent 02 · 14:23' },
  openrouter: { title: 'OPENROUTER', accent: '#a98bff', kind: 'routes', subtitle: 'agent 03 · 14:23' },
};

const DESK_Z = 1.30;      // centre of the worker desks
const CHAR_Z = 1.98;      // hips of the seated worker
const WORKERS = [
  { key: 'gemini', name: 'GEMINI', x: -4.2, model: 'q_Casual', accent: '#6f9dff' },
  { key: 'grok', name: 'GROK', x: 0.0, model: 'q_w_Formal', accent: '#dfe4ec' },
  { key: 'openrouter', name: 'OPENROUTER', x: 4.2, model: 'q_Casual2', accent: '#a98bff' },
];

const charSpecs = [];
for (const wkr of WORKERS) {
  const desk = makeDesk({ w: 2.35, d: 1.15, h: 0.75 });
  desk.position.set(wkr.x, 0, DESK_Z);
  scene.add(desk);

  const s = SCREEN[wkr.key];
  const mon = makeMonitor({ w: 0.74, h: 0.45, tex: screenTexture(s), accent: s.accent });
  mon.position.set(wkr.x, 1.06, DESK_Z - 0.34);
  scene.add(mon);

  const kb = makeKeyboard();
  kb.position.set(wkr.x - 0.06, 0.777, DESK_Z + 0.235);   // under the hands' measured rest position
  scene.add(kb);
  const mouse = makeMouse();
  mouse.position.set(wkr.x - 0.26, 0.775, DESK_Z + 0.285);
  scene.add(mouse);

  const mug = makeMug();
  mug.position.set(wkr.x + 0.86, 0.777, DESK_Z + 0.2);
  scene.add(mug);

  const nb = makeNotebook();
  nb.position.set(wkr.x - 0.8, 0.777, DESK_Z + 0.28);
  nb.rotation.y = 0.2;
  scene.add(nb);

  const plaque = makePlaque(wkr.name, s.accent);
  plaque.position.set(wkr.x, 0.665, DESK_Z + 0.585);
  plaque.rotation.x = -0.12;
  scene.add(plaque);

  const chair = makeChair();
  chair.position.set(wkr.x, 0, CHAR_Z);
  chair.rotation.y = Math.PI;
  scene.add(chair);

  const tower = makeTower(0.82, (wkr.x + 4.2) / 8.4);
  tower.position.set(wkr.x + 0.94, 0.775, DESK_Z - 0.10);   // on the desk top, beside the monitor
  tower.rotation.y = -Math.PI / 2;                          // squared to the desk, glass toward the room
  scene.add(tower);

  charSpecs.push({ x: wkr.x, y: 0, z: CHAR_Z, faceY: Math.PI, model: wkr.model, name: wkr.name, kind: 'worker' });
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
const supDesk = makeDesk({ w: 3.3, d: 1.25, h: 0.78 });
supDesk.position.set(0, PLAT.h, SUP_Z + 0.9);
scene.add(supDesk);

const supMonL = makeMonitor({ w: 0.88, h: 0.53, tex: win11Texture(), accent: '#e8c25c' });
supMonL.position.set(-1.18, PLAT.h + 1.10, SUP_Z + 1.20);
supMonL.rotation.y = Math.PI - 0.34;   // screen faces Nova, not the room
scene.add(supMonL);

const supMonR = makeMonitor({ w: 0.66, h: 0.40, tex: screenTexture({ title: 'WORKERS', accent: '#8fb0ff', kind: 'routes', subtitle: '3 online' }), accent: '#8fb0ff' });
supMonR.position.set(1.12, PLAT.h + 1.06, SUP_Z + 1.16);
supMonR.rotation.y = Math.PI + 0.34;  // screen faces Nova, not the room
scene.add(supMonR);

const supKb = makeKeyboard();
supKb.position.set(0, PLAT.h + 0.807, SUP_Z + 1.35);
scene.add(supKb);

const supPlaque = makePlaque('NOVA', '#e8c25c');
supPlaque.position.set(0, PLAT.h + 0.70, SUP_Z + 1.56);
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

const supChair = makeChair();
supChair.position.set(0, PLAT.h, SUP_Z);
scene.add(supChair);

const novaTower = makeTower(1.0, 0.5);
novaTower.position.set(1.30, PLAT.h + 0.805, SUP_Z + 1.34);  // on her desk, right of the screens
novaTower.rotation.y = -Math.PI / 2;
scene.add(novaTower);

charSpecs.push({ x: 0, y: PLAT.h, z: SUP_Z, faceY: 0, model: 'q_Suit', name: 'NOVA', kind: 'super' });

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
const wallTex = canvasTexture(2048, 900, (ctx, w, h) => {
  ctx.fillStyle = '#06080c'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#2b2413'; ctx.lineWidth = 6; ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.fillStyle = '#e8c25c'; ctx.font = `bold 62px ${FONT}`;
  ctx.fillText('NOVA', 70, 108);
  ctx.fillStyle = '#586172'; ctx.font = `28px ${MONO}`;
  ctx.fillText('supervisor · dispatching to 3 workers', 268, 103);
  const rows = [['GEMINI', '#6f9dff', 'building landing page', 82], ['GROK', '#dfe4ec', 'drafting pricing copy', 64], ['OPENROUTER', '#a98bff', 'routing 3 providers', 91]];
  rows.forEach((r, i) => {
    const y = 200 + i * 150;
    ctx.fillStyle = '#0a0e14'; ctx.fillRect(60, y, w - 120, 118);
    ctx.strokeStyle = '#151a23'; ctx.lineWidth = 2; ctx.strokeRect(60, y, w - 120, 118);
    ctx.beginPath(); ctx.arc(110, y + 59, 13, 0, 7); ctx.fillStyle = r[1]; ctx.fill();
    ctx.fillStyle = '#eef2f8'; ctx.font = `bold 38px ${FONT}`;
    ctx.fillText(r[0], 148, y + 50);
    ctx.fillStyle = '#8b95a6'; ctx.font = `25px ${MONO}`;
    ctx.fillText(r[2], 148, y + 90);
    ctx.fillStyle = '#141a24'; ctx.fillRect(w - 660, y + 44, 460, 15);
    ctx.fillStyle = r[1]; ctx.fillRect(w - 660, y + 44, 460 * r[3] / 100, 15);
    ctx.fillStyle = '#eef2f8'; ctx.font = `bold 28px ${MONO}`;
    ctx.fillText(r[3] + '%', w - 165, y + 61);
  });
  ctx.fillStyle = '#e8c25c'; ctx.font = `25px ${MONO}`;
  ctx.fillText('3 agents online  ·  queue 2  ·  files 1', 62, h - 56);
});
const wallScreen = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 2.0),
  new THREE.MeshStandardMaterial({ map: wallTex, emissiveMap: wallTex, emissive: 0xffffff, emissiveIntensity: 1.1, color: 0x000000, roughness: 1 }));
wallScreen.position.set(-ROOM.w / 2 + 0.06, 1.95, -3.35);
wallScreen.rotation.y = Math.PI / 2;
scene.add(wallScreen);
scene.add((() => { const f = box(0.05, 2.16, 4.76, mat(0x090a0d, 0.5, 0.3), -ROOM.w / 2 + 0.02, 1.95, -3.35); return f; })());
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
key.shadow.mapSize.set(2048, 2048);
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

for (const wkr of WORKERS) {
  const l = new THREE.PointLight(0xffd6a0, 0.95, 7.5, 2);
  l.position.set(wkr.x, 3.05, DESK_Z + 0.35);
  scene.add(l);
  practicals.push({ light: l, base: 0.95 });
}

// ---------------------------------------------------------------- characters
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const load = u => new Promise((res, rej) => loader.load(u, res, undefined, rej));

async function placeCharacter(spec) {
  const gltf = await load(`models/${spec.model}.glb`);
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
  const targetH = spec.kind === 'super' ? 1.80 : 1.76;
  root.scale.multiplyScalar(targetH / (b0.max.y - b0.min.y));

  const KEY_PLANE_Y = 0.792;                 // top of the keycaps on the worker desks
  const b = spec.kind === 'super' ? supervisorPose(root) : seatPose(root, { handY: KEY_PLANE_Y + 0.055 });
  const _bn = ['abdomen', 'torso', 'chest', 'head', 'upperarml', 'upperarmr', 'lowerarml', 'lowerarmr', 'handl', 'handr',
    'index2l', 'middle2l', 'ring2l', 'pinky2l', 'index2r', 'middle2r', 'ring2r', 'pinky2r'];
  const _base = {};
  for (const n of _bn) if (b[n]) _base[n] = b[n].rotation.clone();
  movers.push({ b, base: _base, phase: movers.length * 1.73, kind: spec.kind, keyY: spec.kind === 'super' ? null : KEY_PLANE_Y });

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

  INFO.chars.push({
    name: spec.name, model: spec.model, x: spec.x, z: spec.z,
    seatY: +(hipsRel + (spec.y || 0)).toFixed(3),
    headY: +(ext.head.y - groundY + (spec.y || 0)).toFixed(3),
    handsY: +(ext.hands[0].y - groundY + (spec.y || 0)).toFixed(3),
  });
  return holder;
}


// ---------------------------------------------------------------- procedural motion
// Nothing is keyframed: breathing, typing hands, a mouse hand and slow head turns are
// driven straight off the clock, so every character moves on its own rhythm.
const _tipY = new THREE.Vector3();
const FINGERS = [['index2l', 0.0], ['middle2l', 0.55], ['ring2l', 1.1], ['pinky2l', 1.65],
                 ['index2r', 0.28], ['middle2r', 0.83], ['ring2r', 1.38], ['pinky2r', 1.93]];
function animOffice(ts) {
  animSign(ts);
  for (const m of movers) {
    const p = m.phase, b = m.b, base = m.base;
    const breath = Math.sin(ts * 1.05 + p) * 0.011;
    for (const n of ['abdomen', 'torso', 'chest']) {
      if (b[n] && base[n]) b[n].rotation.x = base[n].x + breath * (n === 'chest' ? 1.5 : 0.8);
    }
    if (b.head && base.head) {
      b.head.rotation.y = base.head.y + Math.sin(ts * 0.29 + p * 2.1) * 0.10;
      b.head.rotation.x = base.head.x + Math.sin(ts * 0.46 + p) * 0.022 + breath * 0.6;
    }
    if (m.kind === 'super') continue;              // Nova is talking, not typing
    if (b.lowerarml && base.lowerarml) b.lowerarml.rotation.x = base.lowerarml.x + Math.sin(ts * 7.3 + p) * 0.030;
    if (b.lowerarmr && base.lowerarmr) b.lowerarmr.rotation.x = base.lowerarmr.x + Math.sin(ts * 6.1 + p + 1.7) * 0.026;
    if (b.handl && base.handl) b.handl.rotation.x = base.handl.x + Math.abs(Math.sin(ts * 9.1 + p)) * 0.055;
    if (b.handr && base.handr) b.handr.rotation.x = base.handr.x + Math.abs(Math.sin(ts * 8.3 + p + 0.9) * 0.6) * 0.05;
    for (let i = 0; i < FINGERS.length; i++) {
      const [n, off] = FINGERS[i];
      if (!b[n] || !base[n]) continue;
      const press = Math.max(0, Math.sin(ts * 10.5 + p * 2.7 + off));
      const tipName = n.replace('2', '4');
      const tip = b[tipName];
      let amount = press * 0.30;
      if (m.keyY != null && tip) {
        for (let k = 0; k < 4 && amount > 0.01; k++) {
          b[n].rotation.x = base[n].x + amount;
          b[n].updateMatrixWorld(true);
          const ty = _tipY.setFromMatrixPosition(tip.matrixWorld).y;
          if (ty >= m.keyY + 0.003) break;      // tip clears the keys
          amount *= 0.45;
        }
      }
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
  ambient.intensity = mix(a.amb, b.amb);
  hemi.intensity = mix(a.hemi, b.hemi);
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
  wide: { pos: [3.55, 2.08, 6.55], target: [-0.55, 1.02, -2.30], fov: 55 },
  desk: { pos: [1.18, 1.34, 3.12], target: [-0.12, 1.04, 1.02], fov: 43 },
  hands: { pos: [1.30, 1.16, 1.72], target: [0.0, 0.80, 1.66], fov: 34 },
  supervisor: { pos: [1.30, 2.30, -2.40], target: [-0.15, 1.56, -4.95], fov: 42 },
  novaback: { pos: [1.55, 2.30, -5.55], target: [0.0, 1.30, -3.80], fov: 50 },
  wall: { pos: [0.0, 1.75, -0.60], target: [0.0, 2.35, -6.0], fov: 46 },
  sign: { pos: [0.0, 2.36, -2.35], target: [0.0, 2.36, -6.0], fov: 40 },
  reverse: { pos: [0.1, 1.55, -2.95], target: [0.0, 1.05, 2.4], fov: 48 },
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
for (const wkr of WORKERS) OBST.push({ x: wkr.x, z: DESK_Z, hx: 1.175, hz: 0.575, top: 0.80 });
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
window.__OFFICE = { scene, camera, renderer, composer, THREE, desks: [], pickables: [] };
window.__OFFICE.setCeiling = v => window.__OFFICE_DAY.setCeiling(v);
window.__OFFICE.anim = animOffice;
window.__OFFICE.hands = () => movers.map(m => {
  const o = { kind: m.kind };
  for (const n of ['handl', 'handr']) {
    const bone = m.b[n];
    if (bone) {
      const v = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
      o[n] = [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
    }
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
async function makeHero() {
  const gltf = await load('models/q_Suit.glb');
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

function heroStep(dt) {
  const r = heroRig; if (!r) return;
  const b = r.b, base = r.base;
  r.moving += (r.speed > 0.05 ? 1 : 0) - r.moving;
  const amp = Math.max(0, Math.min(1, r.moving));
  if (amp > 0.02) r.phase += dt * 8.0 * Math.max(0.45, Math.min(1.3, r.speed / 2.3));
  const s = Math.sin(r.phase), c = Math.cos(r.phase);
  const put = (n, k) => { if (b[n] && base[n]) b[n].rotation.x = base[n].x + k; };
  put('upperlegl', s * 0.62 * amp);
  put('upperlegr', -s * 0.62 * amp);
  put('lowerlegl', Math.max(0, -s) * 0.90 * amp);
  put('lowerlegr', Math.max(0, s) * 0.90 * amp);
  put('upperarml', -s * 0.42 * amp);
  put('upperarmr', s * 0.42 * amp);
  put('lowerarml', -0.10 * amp - Math.max(0, -s) * 0.25 * amp);
  put('lowerarmr', -0.10 * amp - Math.max(0, s) * 0.25 * amp);
  put('abdomen', 0.05 * amp + Math.sin(r.phase * 2) * 0.012);
  r.group.position.y = r.baseY + Math.abs(c) * 0.030 * amp;
  r.group.rotation.y = r.yaw;
}

// ---------------------------------------------------------------- run
(async () => {
  for (const spec of charSpecs) {
    try { await placeCharacter(spec); }
    catch (e) { INFO.errors.push(`${spec.model}: ${e.message}`); }
  }
  try { await makeHero(); } catch (e) { INFO.errors.push('hero: ' + e.message); }
  registerDesk('gemini', WORKERS[0].x, DESK_Z + 0.4, 2.6, 2.0);
  registerDesk('grok', WORKERS[1].x, DESK_Z + 0.4, 2.6, 2.0);
  registerDesk('openrouter', WORKERS[2].x, DESK_Z + 0.4, 2.6, 2.0);
  registerDesk('nova', 0, SUP_Z + 1.0, 4.0, 2.6);
  if (SMALL) {
    // phone budget: keep the key, the window and one ceiling trough, drop the rest
    for (const p of practicals.slice(2)) scene.remove(p.light);
    for (const c of ceilLights.slice(1)) scene.remove(c.light);
    for (const tw of towers) if (tw.light) scene.remove(tw.light);
  }
  renderer.compile(scene, camera);
  if (params.get('anim') !== null) animOffice(parseFloat(params.get('anim')) || 0);
  composer.render();
  await new Promise(r => requestAnimationFrame(r));
  composer.render();
  window.__READY = true;
  if (window.__fatalHide) window.__fatalHide();
  // the room runs on its own: the loop is only skipped for a still render (?anim=<phase>)
  const STILL = (params.get('anim') !== null || params.get('cine') === '1') && params.get('live') !== '1';
  if (!STILL) {
    let last = performance.now();
    let elapsed = parseFloat(params.get('anim')) || 0;
    const loop = (now) => {
      const dt = Math.min(0.1, ((now || performance.now()) - last) / 1000);
      last = now || performance.now();
      dayT = (dayT + dt / DAY_PERIOD) % 1;
      rgbPhase = (rgbPhase + dt / 14) % 1;
      elapsed += dt;
      applyDay(dayT);
      animOffice(elapsed);
      camUpdate(dt);
      composer.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
})().catch(e => {
  INFO.errors.push(String((e && e.stack) || e));
  window.__READY = true;
});
