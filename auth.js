// Nova Office - the door. Username and password only: accounts are issued by the office, so
// there is no sign-up here. Supabase stores a bcrypt hash; nothing in this file, and nobody at
// the admin panel, can read an existing password. The admin can only issue a new one.

const CFG = window.NOVA_SUPABASE || {};
const NOT_SET = !CFG.url || !CFG.anonKey || /PASTE_/.test(CFG.url) || /PASTE_/.test(CFG.anonKey);
const SB_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const MAIL_DOMAIN = 'accounts.novaoffice.app';   // internal only, never used for mail

let sb = null;
let session = null;
let profile = null;

const gateHTML = `
<div class="card">
  <div class="mark">N</div>
  <h1>NOVA OFFICE</h1>
  <p class="sub">Sign in to the floor.</p>
  <p class="msg" hidden></p>
  <form data-form="in">
    <label for="g-user">USERNAME</label>
    <input id="g-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required placeholder="your username">
    <label for="g-pass">PASSWORD</label>
    <input id="g-pass" type="password" autocomplete="current-password" required placeholder="your password">
    <button class="primary" type="submit">ENTER THE OFFICE</button>
  </form>
  <p class="fine">Accounts are issued by the office. There is no sign-up here.
  If you have lost your password, ask the admin for a new one.</p>
</div>`;

function mount() {
  if (document.getElementById('gate')) return;
  const gate = document.createElement('div');
  gate.id = 'gate';
  gate.innerHTML = gateHTML;
  document.body.appendChild(gate);
  gate.querySelector('[data-form="in"]').addEventListener('submit', e => { e.preventDefault(); signIn(); });
  const chip = document.createElement('div');
  chip.id = 'acct';
  chip.hidden = true;
  document.body.appendChild(chip);
}

function msg(text, bad) {
  const m = document.querySelector('#gate .msg');
  if (!m) return;
  m.hidden = !text;
  m.textContent = text || '';
  m.classList.toggle('bad', !!bad);
}

function busy(on) {
  document.querySelectorAll('#gate .primary').forEach(b => { b.disabled = !!on; });
}

async function signIn() {
  const username = document.getElementById('g-user').value.trim().toLowerCase();
  const password = document.getElementById('g-pass').value;
  if (!username || !password) return;
  busy(true); msg('');
  const { error } = await sb.auth.signInWithPassword({ email: username + '@' + MAIL_DOMAIN, password });
  busy(false);
  if (error) {
    msg(/invalid login/i.test(error.message) ? 'That username and password do not match an account.' : error.message, true);
    return;
  }
  // a switched-off account is refused here as well as at the database
  if (profile && profile.active === false) {
    await sb.auth.signOut();
    msg('This account has been switched off. Ask the admin.', true);
  }
}

async function loadProfile() {
  profile = null;
  if (!session) return;
  const { data } = await sb.from('profiles').select('username, role, active').eq('id', session.user.id).maybeSingle();
  profile = data || { username: session.user.email.split('@')[0], role: 'user', active: true };
}

function showOffice(on) {
  const gate = document.getElementById('gate');
  const chip = document.getElementById('acct');
  if (on) {
    gate.classList.add('out');
    setTimeout(() => { gate.hidden = true; }, 350);
    chip.hidden = false;
    chip.innerHTML = `<b>${esc(profile.username)}</b>`
      + (profile.role === 'admin' ? '<button data-act="admin">ADMIN</button>' : '')
      + '<button data-act="out">SIGN OUT</button>';
    const outBtn = chip.querySelector('[data-act="out"]');
    if (outBtn) outBtn.onclick = () => sb.auth.signOut();
    const a = chip.querySelector('[data-act="admin"]');
    if (a) a.onclick = openAdmin;
  } else {
    gate.hidden = false;
    gate.classList.remove('out');
    chip.hidden = true;
    document.getElementById('admin')?.setAttribute('hidden', '');
    document.getElementById('g-pass').value = '';
  }
}

async function onSession() {
  if (!session) { showOffice(false); return; }
  await loadProfile();
  if (profile && profile.active === false) {
    await sb.auth.signOut();
    msg('This account has been switched off. Ask the admin.', true);
    return;
  }
  showOffice(true);
}

function openAdmin() {
  let p = document.getElementById('admin');
  if (!p) {
    p = document.createElement('div');
    p.id = 'admin';
    p.innerHTML = `
      <div class="sheet">
        <header>
          <h2>ACCOUNTS</h2>
          <span class="count"></span>
          <button class="close" type="button">CLOSE</button>
        </header>
        <div class="body"><table><thead><tr>
          <th>USERNAME</th><th>ROLE</th><th>STATUS</th><th>LAST SIGN-IN</th><th>STATE</th><th></th>
        </tr></thead><tbody></tbody></table></div>
        <p class="note">Existing passwords cannot be read here or anywhere: only a hash is stored.
        NEW PASSWORD issues a fresh one, shown once for you to hand over.</p>
      </div>`;
    document.body.appendChild(p);
    p.querySelector('.close').onclick = () => { p.hidden = true; };
  }
  p.hidden = false;
  loadUsers();
}

async function loadUsers() {
  const panel = document.getElementById('admin');
  const body = panel.querySelector('tbody');
  const count = panel.querySelector('.count');
  const note = panel.querySelector('.note');
  body.innerHTML = '<tr><td colspan="6" class="dim">loading…</td></tr>';
  const { data, error } = await sb.rpc('admin_users');
  if (error) {
    body.innerHTML = '';
    count.textContent = '';
    note.textContent = 'Could not read the accounts: ' + error.message;
    return;
  }
  const rows = data || [];
  const used = rows.filter(r => r.signed_in).length;
  count.textContent = rows.length + ' ACCOUNTS · ' + (rows.length - used) + ' UNUSED';
  body.innerHTML = rows.map(r => `
    <tr data-u="${esc(r.username)}">
      <td class="mail">${esc(r.username)}</td>
      <td><span class="role ${r.role === 'admin' ? 'admin' : ''}">${esc((r.role || 'user').toUpperCase())}</span></td>
      <td class="dim">${r.signed_in ? 'used' : 'unused'}</td>
      <td class="dim">${r.last_sign_in_at ? fmt(r.last_sign_in_at) : 'never'}</td>
      <td><span class="state ${r.active ? 'on' : 'off'}">${r.active ? 'ACTIVE' : 'OFF'}</span></td>
      <td class="acts">
        <button class="reset" data-act="pw">NEW PASSWORD</button>
        <button class="reset" data-act="toggle">${r.active ? 'SWITCH OFF' : 'SWITCH ON'}</button>
      </td>
    </tr>`).join('');
  body.querySelectorAll('tr[data-u]').forEach(tr => {
    const username = tr.dataset.u;
    const pwBtn = tr.querySelector('[data-act="pw"]');
    const tgBtn = tr.querySelector('[data-act="toggle"]');
    pwBtn.onclick = async () => {
      if (!confirm('Issue a new password for ' + username + '? Their current one stops working.')) return;
      pwBtn.disabled = true;
      const { data: np, error: e } = await sb.rpc('admin_set_password', { p_username: username });
      pwBtn.disabled = false;
      if (e) { note.textContent = 'Could not set a password: ' + e.message; return; }
      tr.querySelector('.acts').innerHTML =
        `<span class="newpw" title="shown once">${esc(np)}</span><button class="reset" data-act="copy">COPY</button>`;
      tr.querySelector('[data-act="copy"]').onclick = () => navigator.clipboard?.writeText(np);
      note.textContent = 'New password for ' + username + ' shown once. Hand it over now; it will not be shown again.';
    };
    tgBtn.onclick = async () => {
      const off = tgBtn.textContent.trim() === 'SWITCH OFF';
      tgBtn.disabled = true;
      const { error: e } = await sb.rpc('admin_set_active', { p_username: username, p_active: !off });
      if (e) { tgBtn.disabled = false; note.textContent = 'Could not change the account: ' + e.message; return; }
      loadUsers();
    };
  });
}

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = iso => { try { return new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (e) { return '—'; } };

(async function boot() {
  mount();
  if (NOT_SET) {
    msg('Accounts are not wired up yet: config.js still holds the placeholder Supabase URL and key.', true);
    busy(true);
    window.__NOVA_AUTH = { ready: false, configured: false };
    return;
  }
  let mod = null;
  try { mod = await import(SB_CDN); } catch (e) { mod = null; }
  if (!mod || !mod.createClient) {
    msg('Could not reach the account service. Check the connection and reload.', true);
    busy(true);
    return;
  }
  sb = mod.createClient(CFG.url, CFG.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  window.__NOVA_AUTH = { ready: true, client: sb };
  const { data } = await sb.auth.getSession();
  session = data.session;
  await onSession();
  sb.auth.onAuthStateChange((_e, s) => { session = s; onSession(); });
})();
