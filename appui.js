// Nova Office - browser app shell around the three.js room.
// Keys live in localStorage only and go straight to the provider from this page.

let LAST_USAGE = null;
const PROVIDERS = {
  gemini: {
    label: 'GEMINI', color: '#6f9dff',
    model: 'gemini-3-flash-preview',
    async call(key, messages, system, onDelta) {
      const body = {
        contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return readSSE(r, onDelta, j => {
        if (j.usageMetadata) LAST_USAGE = j.usageMetadata.totalTokenCount || null;
        return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
      });
    },
  },
  grok: {
    label: 'GROK', color: '#dfe4ec',
    model: 'grok-2-latest',
    url: 'https://api.x.ai/v1/chat/completions',
    async call(key, messages, system, onDelta) { return openaiStyle(this.url, key, this.model, messages, system, onDelta); },
  },
  openrouter: {
    label: 'OPENROUTER', color: '#a98bff',
    model: 'openai/gpt-4o-mini',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    async call(key, messages, system, onDelta) { return openaiStyle(this.url, key, this.model, messages, system, onDelta); },
  },
};

// Server-sent events reader: every chunk that arrives goes straight to the screen.
async function readSSE(res, onDelta, pick) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split('\n');
    buf = parts.pop();
    for (const line of parts) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let j; try { j = JSON.parse(payload); } catch (_) { continue; }
      const piece = pick(j);
      if (piece) { out += piece; if (onDelta) onDelta(piece); }
    }
  }
  return out.trim();
}

async function openaiStyle(url, key, model, messages, system, onDelta) {
  const msgs = system ? [{ role: 'system', content: system }, ...messages] : messages;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: msgs, stream: true, stream_options: { include_usage: true } }),
  });
  if (!r.ok) throw new Error(`${r.status}: ${(await r.text()).slice(0, 300)}`);
  return readSSE(r, onDelta, j => {
    if (j.usage) LAST_USAGE = j.usage.total_tokens || null;
    return (j.choices?.[0]?.delta?.content) || '';
  });
}

const SUPERVISOR_PROMPT = `You are Nova, the supervisor of a small AI office. Three workers sit at desks: gemini, grok, openrouter.
Your job: split the user's task into at most three concrete assignments, one per worker, and reply with JSON only:
{"assignments":[{"to":"gemini","task":"..."}],"merge":"one sentence on how the pieces fit together"}
No prose outside the JSON. If the task only needs one worker, return one assignment.`;

const SUPERVISOR_MERGE = `You are Nova. You will receive the user's original task and the workers' replies. Merge them into one clean, final answer for the user. Do not mention that you are a model. Do not repeat the workers' raw text; produce the finished result.`;

const S = {
  target: 'all',
  keys: JSON.parse(localStorage.getItem('nova.keys') || '{}'),
  people: JSON.parse(localStorage.getItem('nova.people') || '{}'),
  personHist: { karim: [], captain: [], adam: [], layla: [] },
  log: JSON.parse(localStorage.getItem('nova.log') || '[]'),
  files: [],
  ceiling: Number(localStorage.getItem('nova.ceiling') ?? 1),
  history: { gemini: [], grok: [], openrouter: [], nova: [] },
};

const $ = s => document.querySelector(s);
const msgsEl = () => $('#msgs');

function applyCeiling(v) {
  const f = Math.min(1, Math.max(0, v));
  S.ceiling = f;
  localStorage.setItem('nova.ceiling', String(f));
  const on = f > 0.02;
  $('#btnCeil').textContent = on ? 'ON' : 'OFF';
  $('#btnCeil').classList.toggle('gold', on);
  $('#ceilRange').value = String(Math.round(f * 100));
  if (window.__OFFICE && window.__OFFICE.setCeiling) window.__OFFICE.setCeiling(f);
}
function pushCeiling() {
  if (window.__OFFICE && window.__OFFICE.setCeiling) { window.__OFFICE.setCeiling(S.ceiling); return true; }
  return false;
}
function saveKeys() { localStorage.setItem('nova.keys', JSON.stringify(S.keys)); }
function saveLog() { localStorage.setItem('nova.log', JSON.stringify(S.log.slice(-200))); }

function addMsg(who, text, opts = {}) {
  const chat = $('#chat');
  chat.classList.add('open');
  const p = PROVIDERS[who];
  const div = document.createElement('div');
  div.className = 'msg' + (opts.err ? ' err' : '') + (opts.cls ? ' ' + opts.cls : '');
  const color = p ? p.color : (PERSON_COLOR[who] || '#e8c25c');
  const label = p ? p.label : (PERSON_LABEL[who] || who.toUpperCase());
  div.innerHTML = `<div class="who" style="color:${color}">${label}${opts.note ? ' · ' + opts.note : ''}</div><div class="body"></div>`;
  div.querySelector('.body').textContent = text;
  msgsEl().appendChild(div);
  msgsEl().scrollTop = msgsEl().scrollHeight;
  S.log.push({ who, text, at: Date.now(), note: opts.note || '' });
  saveLog();
  if (!opts.err && window.NOVA_FILES && window.NOVA_FILES.decorate) window.NOVA_FILES.decorate(div.querySelector('.body'), text);
}

function setTarget(t) {
  S.target = t;
  document.querySelectorAll('.tgt').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $('#chatTitle').textContent = t === 'all' ? 'EVERYONE' : (PERSON_LABEL[t] || t.toUpperCase());
}

function providerKey(id) { return S.keys[id] || ''; }

// one key slot per person: each of them sits on his own provider, so two people can run on
// different providers at the same time. Nothing here is shared with the provider tabs.
const PERSON_LABEL = { karim: 'KARIM', captain: 'CAPTAIN', adam: 'ADAM', layla: 'LAYLA' };
const PERSON_COLOR = { karim: '#e8eef8', captain: '#9aa6b8', adam: '#6f9dff', layla: '#c4577a' };
const PERSON_PROMPT = {
  karim: 'You are Karim, the researcher in a small AI office. You answer with what you actually know, the sources behind it and short concrete notes. First person, no preamble.',
  captain: 'You are Captain, the team trainer in a small AI office. You answer with drills, steps and corrections a person can follow today. First person, no preamble.',
  adam: 'You are Adam, the programmer in a small AI office. You answer with working code and the exact steps to run it. First person, no preamble.',
  layla: 'You are Layla, the designer in a small AI office. You answer with layout, colour and type decisions, and why. First person, no preamble.',
};
function slotOf(id) {
  const p = S.people[id];
  if (p && p.provider) return p;
  return { provider: CHAR_PROVIDER[id] || 'gemini', key: '' };
}
function slotKey(id) { return String(slotOf(id).key || '').trim(); }
function savePeople() { localStorage.setItem('nova.people', JSON.stringify(S.people)); }

// ---- floating desk labels: name + live state, projected from the 3D anchor
// The room is staffed by six people; the chat panel is still keyed by AI provider, so each
// person is bound to the provider whose desk screen and chat they sit behind.
const CHAR_PROVIDER = { karim: 'gemini', captain: 'grok', adam: 'openrouter', layla: 'gemini', nova: 'supervisor' };
const CHAR_ROLE = { karim: 'researcher', captain: 'team trainer', adam: 'programmer', layla: 'designer', nova: 'office manager' };
const LABELS = Object.keys(CHAR_PROVIDER);
const labelEls = {};
function providerOf(id) { return CHAR_PROVIDER[id] === 'supervisor' ? (S.keys.supervisor || 'gemini') : (CHAR_PROVIDER[id] || id); }
function deskBaseState(id) {
  return providerKey(providerOf(id)) ? 'online' : 'offline';
}
function buildLabels() {
  for (const id of LABELS) {
    const el = document.createElement('div');
    const st = deskBaseState(id);
    el.className = 'lab';
    el.dataset.s = st;
    el.innerHTML = '<i></i><b>' + id.toUpperCase() + '</b><u>' + st + '</u>';
    el.title = CHAR_ROLE[id] || '';
    document.body.appendChild(el);
    labelEls[id] = el;
  }
}
// every monitor is fed from here: real key presence, real calls, real replies
function screen() { return (window.__OFFICE && window.__OFFICE.screen) || null; }
function syncScreens() {
  const sc = screen(); if (!sc) return;
  let queue = 0;
  for (const id of ['gemini', 'grok', 'openrouter']) {
    const s = sc.states[id]; if (!s) continue;
    const hasKey = !!providerKey(id);
    if (s.status === 'working') { queue++; continue; }
    if (!hasKey) sc.set(id, { status: 'offline', note: `no ${PROVIDERS[id].label} key set. Open Keys and paste one; nothing is invented here.` });
    else sc.set(id, { status: 'idle', note: `${PROVIDERS[id].label} key set. Waiting for a task.` });
  }
  // each person has his own key slot and his own monitor: nothing is mirrored from a provider tab
  for (const id of LABELS) {
    if (id === 'nova') continue;
    if (!sc.states[id]) continue;
    const s2 = sc.states[id];
    if (s2.status === 'working') { queue++; continue; }
    if (s2.status === 'error') continue;
    const slot = slotOf(id);
    const label = PERSON_LABEL[id] || id.toUpperCase();
    if (slotKey(id)) sc.set(id, { status: 'idle', note: `${label} on ${PROVIDERS[slot.provider].label}. Waiting for work.` });
    else sc.set(id, { status: 'offline', note: `${label} has no key yet. Open Keys and paste one.` });
  }
  sc.set('board', { queue, files: S.files.length });
}
function setDeskState(id, st) {
  const el = labelEls[id];
  if (!el) return;
  el.dataset.s = st;
  el.querySelector('u').textContent = st;
}
function refreshLabels() {
  for (const id of LABELS) {
    const el = labelEls[id];
    if (el && el.dataset.s !== 'working') setDeskState(id, deskBaseState(id));
  }
}
function tickLabels() {
  requestAnimationFrame(tickLabels);
  const O = window.__OFFICE, INFO = window.__INFO;
  if (!O || !O.camera || !INFO || !INFO.chars) return;
  if (!window.__LV) window.__LV = { p: new O.THREE.Vector3(), q: new O.THREE.Vector3() };
  const p = window.__LV.p, q = window.__LV.q;
  for (const c of INFO.chars) {
    const el = labelEls[String(c.name || '').toLowerCase()];
    if (!el || c.x === undefined) continue;
    q.set(c.x, c.headY + 0.32, c.z);
    const dist = O.camera.position.distanceTo(q);
    p.copy(q).project(O.camera);
    const sx = (p.x * 0.5 + 0.5) * innerWidth;
    const sy = (-p.y * 0.5 + 0.5) * innerHeight;
    const op = p.z > 1 ? 0 : Math.max(0.10, Math.min(0.82, 0.95 - dist / 24));
    const fs = Math.max(7, Math.min(11, 13.5 - dist * 0.42));   // a small tag at any distance
    el.style.fontSize = fs.toFixed(1) + 'px';
    el.style.opacity = op.toFixed(3);
    el.style.transform = 'translate(-50%,-100%) translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px)';
  }
  // the manager is the door to the real Nova: a normal link pinned over her body, so a tap on a
  // phone works the same as a click on a desktop
  const link = document.getElementById('mgrLink');
  if (link) {
    const mgr = INFO.chars.find(c => String(c.name).toUpperCase() === 'NOVA');
    if (!mgr) link.style.display = 'none';
    else {
      const top = new O.THREE.Vector3(mgr.x, mgr.headY + 0.16, mgr.z).project(O.camera);
      const bot = new O.THREE.Vector3(mgr.x, mgr.seatY - 0.12, mgr.z).project(O.camera);
      if (top.z > 1 || bot.z > 1) link.style.display = 'none';
      else {
        const x1 = (top.x * 0.5 + 0.5) * innerWidth, y1 = (-top.y * 0.5 + 0.5) * innerHeight;
        const x2 = (bot.x * 0.5 + 0.5) * innerWidth, y2 = (-bot.y * 0.5 + 0.5) * innerHeight;
        const h = Math.max(26, Math.abs(y2 - y1) + 8), w = Math.max(30, h * 0.55);
        link.style.display = 'block';
        link.style.width = w.toFixed(1) + 'px';
        link.style.height = h.toFixed(1) + 'px';
        link.style.left = (x1 - w / 2).toFixed(1) + 'px';
        link.style.top = (Math.min(y1, y2) - 4).toFixed(1) + 'px';
      }
    }
  }
}

async function ask(workerId, prompt) {
  const p = PROVIDERS[workerId];
  const key = providerKey(workerId);
  if (!key) {
    const sc = screen();
    if (sc) sc.set(workerId, { status: 'offline', note: `no ${p.label} key set. Open Keys and paste one.` });
    addMsg(workerId, `No ${p.label} key yet. Open Keys and paste it.`, { err: true });
    return '';
  }
  const hist = S.history[workerId];
  hist.push({ role: 'user', content: prompt });
  setDeskState(workerId, 'working');
  LAST_USAGE = null;
  const sc = screen();
  if (sc) sc.set(workerId, { status: 'working', task: prompt, lines: [], shown: 0, total: 0, elapsed: 0, tokens: null, startedAt: performance.now() });
  try {
    const reply = await p.call(key, hist.slice(-12), undefined, (delta) => {
      if (sc) sc.append(workerId, delta);
    });
    hist.push({ role: 'assistant', content: reply });
    if (sc) sc.stream(workerId, reply || '', { tokens: LAST_USAGE, status: 'working' });
    addMsg(workerId, reply || '(empty reply)');
    setDeskState(workerId, 'online');
    return reply;
  } catch (e) {
    const msg = /Failed to fetch|NetworkError|TypeError/i.test(String(e.message))
      ? `${p.label}: the browser call did not go through. Most likely CORS: ${p.url || 'this endpoint'} does not allow calls straight from a web page. That needs a small proxy; nothing else in the app changes.`
      : `${p.label} error: ${e.message}`;
    if (sc) sc.set(workerId, { status: 'error', note: msg.slice(0, 300), task: prompt });
    addMsg(workerId, msg, { err: true });
    setDeskState(workerId, 'error');
    setTimeout(refreshLabels, 5000);
    return '';
  }
}

// A named person works on his own provider and his own key, and his desk monitor carries the
// exchange with Mizo plus the real numbers: characters typed, percent, seconds, tokens.
async function askPerson(id, prompt) {
  const label = PERSON_LABEL[id] || id.toUpperCase();
  const slot = slotOf(id);
  const prov = PROVIDERS[slot.provider] ? slot.provider : 'gemini';
  const p = PROVIDERS[prov];
  const key = slotKey(id);
  const sc = screen();
  if (!key) {
    if (sc) sc.set(id, { status: 'offline', note: `${label} has no key yet. Open Keys and paste one for ${label}.` });
    addMsg(id, `I have no ${p.label} key yet. Open Keys and paste mine.`, { err: true });
    return '';
  }
  const hist = S.personHist[id] || (S.personHist[id] = []);
  hist.push({ role: 'user', content: prompt });
  setDeskState(id, 'working');
  LAST_USAGE = null;
  if (sc) sc.set(id, { status: 'working', task: prompt, elapsed: 0, tokens: null, startedAt: performance.now(),
    buf: 'MIZO \u203a ' + prompt + '\n\n' + label + ' \u203a ', lines: [], shown: 0, total: 0 });
  try {
    const reply = await p.call(key, hist.slice(-12), PERSON_PROMPT[id], (delta) => {
      if (sc) sc.append(id, delta);
    });
    hist.push({ role: 'assistant', content: reply });
    if (sc) sc.set(id, { tokens: LAST_USAGE });
    addMsg(id, reply || '(empty reply)');
    setDeskState(id, 'online');
    return reply;
  } catch (e) {
    const msg = /Failed to fetch|NetworkError|TypeError/i.test(String(e.message))
      ? `${label}: the browser call did not go through. Most likely CORS: ${p.url || 'this endpoint'} does not allow calls straight from a web page. That needs a small proxy; nothing else in the app changes.`
      : `${label} error: ${e.message}`;
    if (sc) sc.set(id, { status: 'error', note: msg.slice(0, 300), task: prompt });
    addMsg(id, msg, { err: true });
    setDeskState(id, 'error');
    setTimeout(refreshLabels, 5000);
    return '';
  }
}

async function askNova(prompt) {
  const sup = S.keys.supervisor || 'gemini';
  const key = providerKey(sup);
  if (!key) { addMsg('nova', `Nova runs on ${sup} and needs that key. Open Keys.`, { err: true }); return; }
  setDeskState('nova', 'working');
  addMsg('nova', 'Splitting the task...', { note: 'supervisor' });
  let plan;
  try {
    plan = await PROVIDERS[sup].call(key, [{ role: 'user', content: prompt }], SUPERVISOR_PROMPT);
  } catch (e) {
    addMsg('nova', `Supervisor call failed: ${e.message}`, { err: true });
    return;
  }
  let parsed = null;
  try { parsed = JSON.parse(plan.replace(/^```(json)?|```$/g, '').trim()); } catch (_) {}
  if (!parsed || !parsed.assignments) {
    addMsg('nova', `Supervisor did not return a plan. Raw: ${plan.slice(0, 400)}`, { err: true });
    return;
  }
  addMsg('nova', parsed.assignments.map(a => `${a.to}: ${a.task}`).join('\n'), { note: 'plan' });
  const results = await Promise.all(parsed.assignments.map(async a => {
    const id = (a.to || '').toLowerCase();
    if (!PROVIDERS[id]) return null;
    const r = await ask(id, a.task);
    return r ? { id, r } : null;
  }));
  const joined = results.filter(Boolean).map(x => `${x.id.toUpperCase()}:\n${x.r}`).join('\n\n');
  if (!joined) { addMsg('nova', 'No worker returned anything to merge.', { err: true }); return; }
  try {
    const merged = await PROVIDERS[sup].call(key, [{ role: 'user', content: `Original task: ${prompt}\n\nWorker replies:\n${joined}` }], SUPERVISOR_MERGE);
    addMsg('nova', merged, { note: 'merged' });
    setDeskState('nova', 'online');
  } catch (e) {
    addMsg('nova', `Merge failed: ${e.message}`, { err: true });
  }
}

async function send() {
  const text = $('#say').value.trim();
  if (!text) return;
  $('#say').value = '';
  if (S.target === 'nova') {
    // Nova is a person, not a model: when the bridge is set up, the message goes to her inbox
    // and her reply comes back through the poll. Without it, the old supervisor call still runs.
    if (window.NOVA_BRIDGE && window.NOVA_BRIDGE.ready()) {
      addMsg('you', text, { cls: 'mine' });
      await window.NOVA_BRIDGE.send(text);
      return;
    }
    return askNova(text);
  }
  if (PERSON_LABEL[S.target]) {
    addMsg('you', text, { cls: 'mine' });
    await askPerson(S.target, text);
    return;
  }
  if (S.target === 'all') {
    const ids = ['gemini', 'grok', 'openrouter'].filter(id => providerKey(id));
    if (!ids.length) { addMsg('gemini', 'No keys saved yet. Open Keys and paste at least one.', { err: true }); return; }
    await Promise.all(ids.map(id => ask(id, text)));
    return;
  }
  await ask(S.target, text);
}

// the bridge renders its replies through here, so they land in the same log and the same panel
window.__NOVA_CHAT__ = {
  msg: (who, text, err) => addMsg(who, text, { err: !!err }),
  reply: (text) => addMsg('nova', text, { note: 'from Nova', cls: 'nova-reply' }),
  sent: text => addMsg('you', text, { cls: 'mine' })
};

// ---------------------------------------------------------------- wiring
function boot() {
  setTarget('all');
  $('#send').onclick = send;
  $('#say').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
  document.querySelectorAll('.tgt').forEach(b => b.onclick = () => setTarget(b.dataset.t));
  $('#btnClose').onclick = () => $('#chat').classList.remove('open');
  // quality switch: scene.js owns the level, this only cycles it and reloads
  const qBtn = $('#btnQuality');
  const Q_ORDER = ['low', 'medium', 'high'];
  const paintQuality = () => {
    const o = window.__OFFICE;
    if (!qBtn || !o || !o.quality) return;
    qBtn.textContent = 'Quality: ' + o.quality.charAt(0).toUpperCase() + o.quality.slice(1);
    qBtn.title = 'Graphics level: low, medium, high. Click to cycle.';
  };
  paintQuality();
  if (qBtn) {
    const qTimer = setInterval(() => { if (window.__OFFICE) { paintQuality(); clearInterval(qTimer); } }, 120);
    qBtn.onclick = () => {
      const o = window.__OFFICE;
      const cur = (o && o.quality) || 'low';
      const next = Q_ORDER[(Q_ORDER.indexOf(cur) + 1) % Q_ORDER.length];
      if (o && o.setQuality) o.setQuality(next);
      else { localStorage.setItem('nova.quality', next); location.reload(); }
    };
  }
  $('#btnKeys').onclick = () => {
    $('#k-gemini').value = S.keys.gemini || '';
    $('#k-grok').value = S.keys.grok || '';
    $('#k-openrouter').value = S.keys.openrouter || '';
    $('#k-supervisor').value = S.keys.supervisor || 'gemini';
    for (const id of ['karim', 'captain', 'adam', 'layla']) {
      const slot = slotOf(id);
      const pv = document.getElementById('p-' + id + '-prov');
      const kv = document.getElementById('p-' + id + '-key');
      if (pv) pv.value = slot.provider;
      if (kv) kv.value = slot.key || '';
    }
    $('#keysModal').classList.add('open');
  };
  $('#closeKeys').onclick = () => $('#keysModal').classList.remove('open');
  $('#saveKeys').onclick = () => {
    S.keys.gemini = $('#k-gemini').value.trim();
    S.keys.grok = $('#k-grok').value.trim();
    S.keys.openrouter = $('#k-openrouter').value.trim();
    S.keys.supervisor = $('#k-supervisor').value;
    saveKeys();
    for (const id of ['karim', 'captain', 'adam', 'layla']) {
      const pv = document.getElementById('p-' + id + '-prov');
      const kv = document.getElementById('p-' + id + '-key');
      const prev = slotOf(id);
      S.people[id] = { provider: (pv && pv.value) || prev.provider, key: ((kv && kv.value) || '').trim() };
    }
    savePeople();
    $('#keyNote').textContent = 'Saved in this browser only.';
    refreshLabels();
    syncScreens();
  };
  $('#btnFiles').onclick = () => { if (window.NOVA_FILES) window.NOVA_FILES.open(); };
  $('#mic').onclick = startMic;
  $('#btnCeil').onclick = () => applyCeiling(S.ceiling > 0.02 ? 0 : (S.lastCeil || 1));
  $('#ceilRange').oninput = e => { S.lastCeil = Number(e.target.value) / 100 || 0.0001; applyCeiling(Number(e.target.value) / 100); };
  buildLabels();
  refreshLabels();
  syncScreens();
  setInterval(syncScreens, 3000);
  requestAnimationFrame(tickLabels);
  applyCeiling(S.ceiling);
  let tries = 0;
  const ceilit = setInterval(() => { if (pushCeiling() || ++tries > 40) clearInterval(ceilit); }, 250);

  // desk picking in the 3D room
  const canvas = document.querySelector('canvas');
  const ray = new window.__OFFICE.THREE.Raycaster();
  const pt = new window.__OFFICE.THREE.Vector2();
  canvas.addEventListener('click', ev => {
    const r = canvas.getBoundingClientRect();
    pt.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
    pt.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(pt, window.__OFFICE.camera);
    const hit = ray.intersectObjects(window.__OFFICE.pickables, false)[0];
    if (hit) {
      const desk = hit.object.userData.desk;
      const prov = desk === 'nova' ? 'nova' : (CHAR_PROVIDER[desk] || desk);
      setTarget(prov);
      $('#chat').classList.add('open');
      addMsg(prov, `You are talking to ${prov === 'nova' ? 'Nova' : PROVIDERS[prov].label}.`, { note: desk === 'nova' ? 'desk' : desk });
    }
  });
}

function startMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    addMsg('gemini', 'This browser has no speech recognition. Chrome on Android or desktop has it; a WebView usually does not.', { err: true });
    return;
  }
  const rec = new SR();
  rec.lang = 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  $('#mic').classList.add('rec');
  rec.onresult = ev => {
    const said = ev.results[0][0].transcript.trim();
    $('#say').value = said;
    routeByVoice(said);
  };
  rec.onerror = e => addMsg('gemini', `Mic error: ${e.error}`, { err: true });
  rec.onend = () => $('#mic').classList.remove('rec');
  rec.start();
}

function routeByVoice(said) {
  const s = said.toLowerCase();
  const hit = ['gemini', 'grok', 'openrouter', 'nova'].find(n => s.startsWith(n) || s.includes(` ${n} `));
  if (hit) { setTarget(hit); $('#say').value = said.replace(new RegExp(hit, 'i'), '').trim(); }
  else if (/all of you|everyone|all/.test(s)) { setTarget('all'); $('#say').value = said.replace(/all of you|everyone|all/i, '').trim(); }
}

if (window.__READY) boot();
else {
  const t = setInterval(() => { if (window.__READY) { clearInterval(t); boot(); } }, 200);
}
window.__APP = { S, ask, askNova, send, setTarget };

// ---- camera controls: preset views, walk toggle, touch stick
(function () {
  if (!window.__CAM) return;
  const views = document.getElementById('views');
  if (views) views.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'btnWalk') { window.__CAM.toggleWalk(); return; }
    if (b.dataset.view) window.__CAM.setView(b.dataset.view, false);
  });
  window.__camHud = function () {
    const walk = window.__CAM.mode() === 'walk';
    const wb = document.getElementById('btnWalk');
    if (wb) { wb.textContent = walk ? 'Exit walk' : 'Walk'; }
    const st = document.getElementById('stick');
    if (st) st.hidden = !(walk && ('ontouchstart' in window || navigator.maxTouchPoints > 0));
  };
  const st = document.getElementById('stick');
  const knob = st && st.querySelector('i');
  let active = null;
  function move(dx, dy) {
    const r = 34;
    const m = Math.min(1, Math.hypot(dx, dy) / r);
    const a = Math.atan2(dy, dx);
    const x = Math.cos(a) * m, y = Math.sin(a) * m;
    if (knob) knob.style.transform = 'translate(' + (x * 26).toFixed(1) + 'px,' + (y * 26).toFixed(1) + 'px)';
    window.__CAM.setStick(x, y);
  }
  if (st) {
    st.addEventListener('pointerdown', (e) => {
      active = e.pointerId; st.setPointerCapture(e.pointerId);
      const r = st.getBoundingClientRect();
      move(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
    });
    st.addEventListener('pointermove', (e) => {
      if (e.pointerId !== active) return;
      const r = st.getBoundingClientRect();
      move(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
    });
    const end = (e) => {
      if (e.pointerId !== active) return;
      active = null;
      if (knob) knob.style.transform = '';
      window.__CAM.setStick(0, 0);
    };
    st.addEventListener('pointerup', end);
    st.addEventListener('pointercancel', end);
  }
  if (window.__camHud) window.__camHud();
})();
