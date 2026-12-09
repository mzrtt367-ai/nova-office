// Live screens. Every monitor draws from a state object fed by the real app: no baked images,
// no random noise, no invented activity. If a provider has no key the screen says so.
import * as THREE from 'three';

const FONT = '"Inter", system-ui, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, monospace';

export const SCREENS = {};

function blank(id, opts) {
  return {
    id, kind: opts.kind || 'worker', label: opts.label || id.toUpperCase(), accent: opts.accent || '#6f9dff',
    status: 'offline', note: 'not connected', task: '',
    lines: [], shown: 0, total: 0, chars: 0, tokens: null,
    startedAt: 0, elapsed: 0, queue: 0, dirty: true, lastDraw: 0,
  };
}

export function makeSurface(id, opts) {
  const cv = document.createElement('canvas');
  cv.width = opts.w || 1024; cv.height = opts.h || 640;
  const ctx = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const s = blank(id, opts);
  s.canvas = cv; s.ctx = ctx; s.tex = tex;
  SCREENS[id] = s;
  if (s.kind === 'board') { s.ctx.fillStyle = '#0a0d12'; s.ctx.fillRect(0, 0, cv.width, cv.height); s.tex.needsUpdate = true; }
  else draw(s);
  return tex;
}

// real numbers only: what has actually arrived, what has actually been typed out
// how often a dirty desk screen is redrawn: 80ms at high quality, 140 at medium, 220 at low.
// The text still lands at the same pace; the canvas is simply painted less often.
let DRAW_MS = 80;
export function setScreenRate(ms) { DRAW_MS = ms || 80; }

export function setScreen(id, patch) {
  const s = SCREENS[id]; if (!s) return;
  Object.assign(s, patch); s.dirty = true;
}
export function streamScreen(id, text, extra = {}) {
  const s = SCREENS[id]; if (!s) return;
  s.lines = String(text || '').split('\n').slice(-40);
  s.total = s.lines.reduce((n, l) => n + l.length, 0);
  s.chars = s.total; s.shown = Math.min(s.shown, s.total);
  Object.assign(s, extra); s.dirty = true;
}
// text arriving from the network: the buffer is the truth, the typing animation follows it
export function appendScreen(id, delta) {
  const s = SCREENS[id]; if (!s) return;
  s.buf = (s.buf || '') + delta;
  s.lines = s.buf.split('\n').slice(-40);
  s.total = s.buf.length;
  s.dirty = true;
}

export function typingIntensity(id) {
  const s = SCREENS[id];
  if (!s || s.status !== 'working') return 0;
  return s.shown < s.total ? 1 : 0;
}

const STATUS_COLOR = { working: '#5fd18a', idle: '#8b98ad', waiting: '#e8c25c', offline: '#5a626f', error: '#ef6b6b' };
const STATUS_TEXT = { working: 'WORKING', idle: 'IDLE', waiting: 'WAITING', offline: 'OFFLINE', error: 'ERROR' };

function wrap(ctx, text, maxW) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    let line = '';
    for (const word of raw.split(/(\s+)/)) {
      const t = line + word;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = word.trimStart(); }
      else line = t;
    }
    out.push(line);
  }
  return out;
}

function draw(s) {
  const { ctx, canvas: cv } = s; const w = cv.width, h = cv.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#070a0e'; ctx.fillRect(0, 0, w, h);
  // header
  ctx.fillStyle = '#0c1016'; ctx.fillRect(0, 0, w, 74);
  ctx.fillStyle = s.accent; ctx.fillRect(0, 72, w, 3);
  ctx.beginPath(); ctx.arc(44, 37, 10, 0, 7); ctx.fillStyle = s.accent; ctx.fill();
  ctx.fillStyle = '#eef2f8'; ctx.font = `bold 29px ${FONT}`; ctx.fillText(s.label, 68, 47);
  const col = STATUS_COLOR[s.status] || '#8b98ad';
  ctx.beginPath(); ctx.arc(w - 214, 37, 9, 0, 7); ctx.fillStyle = col; ctx.fill();
  ctx.fillStyle = col; ctx.font = `bold 20px ${MONO}`; ctx.fillText(STATUS_TEXT[s.status] || '', w - 196, 45);
  if (s.elapsed > 0) { ctx.fillStyle = '#5a626f'; ctx.font = `19px ${MONO}`; ctx.fillText((s.elapsed / 1000).toFixed(1) + 's', w - 96, 45); }

  // body
  const top = 96, bottom = h - 118, maxW = w - 80;
  if (s.status === 'offline' || s.status === 'error') {
    ctx.fillStyle = s.status === 'error' ? '#3a1d1f' : '#111722';
    ctx.fillRect(28, top, w - 56, bottom - top);
    ctx.fillStyle = col; ctx.font = `bold 42px ${MONO}`;
    ctx.fillText(STATUS_TEXT[s.status], 60, top + 86);
    ctx.fillStyle = '#9aa6b8'; ctx.font = `24px ${FONT}`;
    let y = top + 140;
    for (const l of wrap(ctx, s.note || '', w - 120).slice(0, 6)) { ctx.fillText(l, 60, y); y += 34; }
  } else if (s.total === 0) {
    ctx.fillStyle = '#101722'; ctx.fillRect(28, top, w - 56, bottom - top);
    ctx.fillStyle = '#7c8698'; ctx.font = `26px ${FONT}`;
    ctx.fillText(s.status === 'working' ? 'waiting for the first token...' : 'idle · no task running', 60, top + 60);
    if (s.note) { ctx.fillStyle = '#5a626f'; ctx.font = `21px ${MONO}`; ctx.fillText(s.note, 60, top + 100); }
  } else {
    ctx.fillStyle = '#0e141d'; ctx.fillRect(28, top, w - 56, bottom - top);
    ctx.font = `20px ${MONO}`;
    // walk the real text and stop at the number of characters that have actually been typed
    let budget = s.shown, y = top + 34;
    for (const raw of s.lines) {
      for (const line of wrap(ctx, raw, maxW)) {
        if (budget <= 0) break;
        const piece = line.slice(0, budget);
        ctx.fillStyle = '#cfd8e6'; ctx.fillText(piece, 44, y);
        budget -= piece.length;
        y += 26;
        if (y > bottom - 20) break;
      }
      if (budget <= 0 || y > bottom - 20) break;
      y += 8;
    }
    if (budget > 0) { // caret at the end of what has landed
      ctx.fillStyle = s.accent; ctx.fillRect(46 + Math.min(maxW, 0), y - 18, 10, 18);
    }
  }

  // footer: two bars, both driven by real values
  ctx.fillStyle = '#0c1016'; ctx.fillRect(0, h - 118, w, 118);
  ctx.fillStyle = s.accent; ctx.fillRect(0, h - 120, w, 2);
  const barW = 380, bx = 40, by = h - 92;
  const frac = s.total ? Math.min(1, s.shown / s.total) : 0;
  ctx.fillStyle = '#1a2130'; ctx.fillRect(bx, by, barW, 14);
  ctx.fillStyle = s.accent; ctx.fillRect(bx, by, barW * frac, 14);
  ctx.fillStyle = '#7c8698'; ctx.font = `18px ${MONO}`;
  ctx.fillText(`${s.shown} / ${s.total} chars typed`, bx, by - 12);
  const pct = s.total ? Math.round(100 * Math.min(1, s.shown / s.total)) : 0;
  ctx.fillStyle = s.accent; ctx.font = `bold 20px ${MONO}`;
  ctx.fillText(`${pct}%`, bx + barW + 40, by - 12);
  ctx.fillStyle = '#7c8698'; ctx.font = `18px ${MONO}`;
  ctx.fillText(`${s.elapsed > 0 ? (s.elapsed / 1000).toFixed(1) + 's' : '0.0s'}  ·  ${s.tokens != null ? s.tokens + ' tokens' : 'tokens —'}`, bx + barW + 96, by - 12);
  if (s.queue) ctx.fillText(`queue ${s.queue}`, bx + barW + 210, by - 12);
  const task = (s.task || '').replace(/\s+/g, ' ').slice(0, 72);
  ctx.fillStyle = '#5a626f'; ctx.font = `17px ${MONO}`;
  ctx.fillText(task ? `task: ${task}` : '', bx, h - 40);
  s.dirty = false;
  s.tex.needsUpdate = true;
}

export function tickScreens(dtMs) {
  const now = performance.now();
  for (const id in SCREENS) {
    const s = SCREENS[id];
    if (s.kind === 'board') { if (s.dirty) draw(s); continue; }
    if (s.status === 'working') {
      if (s.startedAt) s.elapsed = now - s.startedAt;
      if (s.shown < s.total) {
        // characters land at typing speed, so the keys and the text move together
        s.shown = Math.min(s.total, s.shown + Math.max(1, Math.round(dtMs * 0.055)));
        s.dirty = true;
      } else if (s.total > 0) { s.status = 'idle'; s.note = 'reply complete'; s.dirty = true; }
      else s.dirty = true;
    }
    if (s.dirty && now - s.lastDraw > DRAW_MS) { s.lastDraw = now; draw(s); }
  }
}

export function drawBoard(states, extra = {}) {
  for (const id in SCREENS) if (SCREENS[id].kind === 'board') boardInto(SCREENS[id], states, extra);
}
function boardInto(s, states, extra) {
  const { ctx, canvas: cv } = s; const w = cv.width, h = cv.height;
  const k = Math.min(w / 1024, h / 640);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e8c25c'; ctx.font = `bold ${34 * k}px ${FONT}`; ctx.fillText('NOVA', 40 * k, 56 * k);
  ctx.fillStyle = '#6b7689'; ctx.font = `${20 * k}px ${MONO}`; ctx.fillText('supervisor · dispatching', 152 * k, 55 * k);
  // the board carries one row per person in the room, so the rows fit themselves to the count
  const n = Math.max(1, states.length);
  const top = 128 * k, bottom = h - 112 * k;
  const step = Math.min(118 * k, (bottom - top) / Math.max(1, n - 1));
  const rowH = Math.min(92 * k, step * 0.80);
  const lf = Math.min(26 * k, rowH * 0.36);
  const nf = Math.min(18 * k, rowH * 0.24);
  let y = top;
  for (const st of states) {
    const col = STATUS_COLOR[st.status] || '#8b98ad';
    const rowTop = y - rowH / 2;
    const b1 = rowTop + rowH * 0.46;
    const b2 = b1 + nf + 4 * k;
    ctx.fillStyle = '#0a0e14'; ctx.fillRect(40 * k, rowTop, w - 80 * k, rowH);
    ctx.beginPath(); ctx.arc(76 * k, y, Math.min(9 * k, rowH * 0.12), 0, 7); ctx.fillStyle = col; ctx.fill();
    ctx.fillStyle = '#eef2f8'; ctx.font = `bold ${lf}px ${FONT}`; ctx.fillText(st.label, 100 * k, b1);
    ctx.fillStyle = '#6b7689'; ctx.font = `${nf}px ${MONO}`; ctx.fillText((st.task || st.note || '').slice(0, 52), 100 * k, b2);
    const frac = st.total ? Math.min(1, st.shown / st.total) : 0;
    ctx.fillStyle = '#161d29'; ctx.fillRect(w - 400 * k, y - 7 * k, 330 * k, 14 * k);
    ctx.fillStyle = col; ctx.fillRect(w - 400 * k, y - 7 * k, 330 * k * frac, 14 * k);
    ctx.fillStyle = col; ctx.font = `bold ${19 * k}px ${MONO}`; ctx.fillText(Math.round(frac * 100) + '%', w - 62 * k, y + 6 * k);
    y += step;
  }
  ctx.fillStyle = '#e8c25c'; ctx.font = `${22 * k}px ${MONO}`;
  const online = states.filter(x => x.status === 'working' || x.status === 'idle').length;
  ctx.fillText(`${online} of ${states.length} online  ·  queue ${extra.queue || 0}  ·  files ${extra.files || 0}`, 40 * k, h - 40 * k);
  s.tex.needsUpdate = true;
}
