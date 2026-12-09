// Nova Office - the two-way bridge between this chat panel and Nova's own agent.
//
// No settings, no token: the page is already signed in to Supabase, so the bridge uses that
// same session. He writes into bridge_inbox, Nova writes into bridge_outbox, and the page
// polls the outbox every few seconds and shows her reply in the panel.
//
//   bridge_inbox   (username, text, created_at, user_id = auth.uid())
//   bridge_outbox  (username, text, in_reply_to, created_at)
//
// Row-level security does the rest: a user can insert only their own inbox row and read only
// the outbox rows addressed to them. Only the admin reads every inbox row.

(function () {
  const POLL_MS = 5000;
  const seenKey = 'nova.bridge.seen';
  let timer = null;
  let sending = false;
  let username = null;

  function sb() { return window.__NOVA_AUTH && window.__NOVA_AUTH.client; }

  async function who() {
    if (username) return username;
    const c = sb();
    if (!c) return null;
    const { data } = await c.auth.getSession();
    const mail = data && data.session && data.session.user && data.session.user.email;
    if (!mail) return null;
    username = mail.split('@')[0];
    return username;
  }

  function seen() {
    try { return new Set(JSON.parse(localStorage.getItem(seenKey) || '[]')); } catch (e) { return new Set(); }
  }
  function markSeen(ids) {
    const s = seen();
    ids.forEach(i => s.add(i));
    localStorage.setItem(seenKey, JSON.stringify([...s].slice(-500)));
  }

  async function send(text) {
    const c = sb();
    const me = await who();
    if (!c || !me || sending) return false;
    sending = true;
    try {
      const { error } = await c.from('bridge_inbox').insert({ username: me, text });
      if (error) throw error;
      return true;
    } catch (e) {
      window.__NOVA_CHAT__ && window.__NOVA_CHAT__.msg('nova', 'Nova could not be reached: ' + e.message, true);
      return false;
    } finally { sending = false; }
  }

  async function poll() {
    const c = sb();
    const me = await who();
    if (!c || !me || !window.__NOVA_CHAT__) return;
    try {
      const { data, error } = await c.from('bridge_outbox')
        .select('id, text, created_at')
        .eq('username', me)
        .order('created_at', { ascending: true })
        .limit(50);
      if (error) throw error;
      const fresh = (data || []).filter(r => !seen().has(r.id));
      if (!fresh.length) return;
      fresh.forEach(r => window.__NOVA_CHAT__.reply(r.text));
      markSeen(fresh.map(r => r.id));
    } catch (e) {
      console.warn('bridge poll:', e.message);
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(poll, POLL_MS);
    poll();
  }

  window.NOVA_BRIDGE = {
    ready: () => !!sb(),
    send,
    start,
    poll,
    username: who
  };

  // the client only exists after auth.js has booted; wait for it, then start polling
  const boot = setInterval(() => {
    if (sb()) { clearInterval(boot); start(); }
  }, 500);
})();
