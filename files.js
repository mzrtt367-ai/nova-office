// Nova Office - the files page.
//
// Everything Nova produces for him lands in one private Supabase Storage bucket, under his
// own username: office-files/<username>/<file>. The page lists that folder and nothing else.
// Nothing is ever public: each download mints a signed URL that lives for two minutes, so a
// copied link stops working almost immediately.

(function () {
  const BUCKET = 'office-files';
  const TTL = 120;          // seconds a download link stays alive
  const MARK = /\[file:\s*([^\]]+)\]/g;

  let busy = false;

  function sb() { return window.__NOVA_AUTH && window.__NOVA_AUTH.client; }

  async function who() {
    const c = sb();
    if (!c) return null;
    const { data } = await c.auth.getSession();
    const mail = data && data.session && data.session.user && data.session.user.email;
    return mail ? mail.split('@')[0] : null;
  }

  function size(n) {
    if (n == null) return '';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }

  function when(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function pathOf(p) {
    // accept "nova01/x.png", "/nova01/x.png" or a full "office-files/nova01/x.png"
    let s = String(p || '').trim().replace(/^\/+/, '');
    if (s.indexOf(BUCKET + '/') === 0) s = s.slice(BUCKET.length + 1);
    return s;
  }

  async function signed(path) {
    const c = sb();
    if (!c) throw new Error('not signed in');
    const { data, error } = await c.storage.from(BUCKET).createSignedUrl(path, TTL);
    if (error) throw error;
    return data.signedUrl;
  }

  async function grab(path, name) {
    const a = el('a');
    a.textContent = 'preparing...';
    try {
      const url = await signed(pathOf(path));
      const link = document.createElement('a');
      link.href = url;
      link.download = name || pathOf(path).split('/').pop();
      link.target = '_blank';   // never replace the office with the file
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      a.textContent = 'downloaded';
      setTimeout(() => { a.textContent = 'Download'; }, 2500);
    } catch (e) {
      a.textContent = 'failed';
      a.title = e.message || String(e);
      setTimeout(() => { a.textContent = 'Download'; }, 3000);
    }
  }

  function chip(path, label) {
    const b = el('button', 'file-chip', label || 'DOWNLOAD ' + pathOf(path).split('/').pop());
    b.type = 'button';
    b.title = 'Signed link, expires in ' + TTL + ' seconds';
    b.onclick = () => {
      b.disabled = true;
      grab(path).finally(() => { b.disabled = false; });
    };
    return b;
  }

  // Turns "[file: nova01/deck.pptx]" in a chat bubble into a real download button.
  // The marker itself never reaches the screen.
  function decorate(bodyEl, text) {
    if (!bodyEl || !text || text.indexOf('[file:') === -1) return;
    const paths = [];
    const clean = String(text).replace(MARK, (m, p) => { paths.push(pathOf(p)); return ''; })
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    bodyEl.textContent = clean;
    if (!paths.length) return;
    const row = el('div', 'file-chips');
    paths.forEach(p => row.appendChild(chip(p)));
    bodyEl.parentNode.appendChild(row);
  }

  function row(f, me) {
    const r = el('div', 'file-row');
    const left = el('div', 'file-name');
    const ico = el('span', 'file-ico', icon(f.name));
    const nm = el('span', 'file-title', f.name.replace(/^\d{8}-\d{6}-/, ''));
    left.appendChild(ico);
    left.appendChild(nm);
    const meta = el('div', 'file-meta', size(f.metadata && f.metadata.size) + ' · ' + when(f.updated_at || f.created_at));
    const dl = el('button', 'btn gold file-dl', 'Download');
    dl.type = 'button';
    dl.onclick = () => { dl.disabled = true; dl.textContent = '...'; grab(me + '/' + f.name, f.name).finally(() => { dl.disabled = false; dl.textContent = 'Download'; }); };
    r.appendChild(left);
    r.appendChild(meta);
    r.appendChild(dl);
    return r;
  }

  function icon(name) {
    const e = String(name).split('.').pop().toLowerCase();
    if (/^(png|jpg|jpeg|gif|webp|heic)$/.test(e)) return 'IMG';
    if (/^(mp4|mov|webm|m4v)$/.test(e)) return 'VID';
    if (e === 'apk') return 'APK';
    if (e === 'pdf') return 'PDF';
    if (/^(zip|rar|7z)$/.test(e)) return 'ZIP';
    if (/^(pptx|key)$/.test(e)) return 'PPT';
    if (/^(docx|doc)$/.test(e)) return 'DOC';
    if (/^(xlsx|csv)$/.test(e)) return 'XLS';
    return 'FILE';
  }

  async function refresh() {
    const body = document.getElementById('filesBody');
    const whoEl = document.getElementById('filesWho');
    if (!body) return;
    const c = sb();
    const me = await who();
    if (whoEl) whoEl.textContent = me ? 'Private to ' + me + ' · links expire in ' + TTL + ' seconds' : '';
    if (!c || !me) { body.innerHTML = ''; body.appendChild(el('div', 'files-note', 'Sign in to see your files.')); return; }
    body.innerHTML = '';
    body.appendChild(el('div', 'files-note', 'Loading...'));
    const { data, error } = await c.storage.from(BUCKET).list(me, {
      limit: 100, sortBy: { column: 'created_at', order: 'desc' }
    });
    body.innerHTML = '';
    if (error) {
      body.appendChild(el('div', 'files-note err', 'Could not load your files: ' + error.message));
      return;
    }
    const files = (data || []).filter(f => f && f.name && f.id);
    if (!files.length) {
      body.appendChild(el('div', 'files-note', 'Nothing here yet. Ask Nova for an image, a video or an app and it lands on this page.'));
      return;
    }
    files.forEach(f => body.appendChild(row(f, me)));
  }

  function open() {
    const p = document.getElementById('filesPage');
    if (!p) return;
    p.hidden = false;
    p.classList.add('open');
    refresh();
  }

  function close() {
    const p = document.getElementById('filesPage');
    if (!p) return;
    p.classList.remove('open');
    p.hidden = true;
  }

  function wire() {
    const b = document.getElementById('btnFiles');
    if (b) b.onclick = open;
    const x = document.getElementById('filesClose');
    if (x) x.onclick = close;
    const r = document.getElementById('filesRefresh');
    if (r) r.onclick = () => { if (!busy) { busy = true; refresh().finally(() => { busy = false; }); } };
  }

  window.NOVA_FILES = { open, close, refresh, decorate, chip, who };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
