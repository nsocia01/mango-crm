// Login, plus the small database interface that app.js uses, backed by Supabase.
(() => {
  const version = new URL(document.currentScript.src).search; // the ?v= number set in index.html
  const $ = id => document.getElementById(id);
  const gate = $('gate'), shell = $('shell');
  const { url, key } = window.CRM_CONFIG || {};
  const card = (title, body) => { gate.innerHTML = `<div class="card login"><h1>${title}</h1>${body}<p id="gmsg" class="gmsg" role="alert"></p></div>`; };
  const msg = (t, ok) => { const m = $('gmsg'); m.textContent = t; m.className = 'gmsg' + (ok ? ' ok' : ''); };
  if (!url || !key) { card('Not connected yet', '<p class="mut">This page still needs its Supabase address and public key.</p>'); return; }

  // An invite or reset email opens this page with a type in the address. Read it before Supabase clears it.
  const linkType = new URLSearchParams(location.hash.slice(1)).get('type') || new URLSearchParams(location.search).get('type');
  const linkError = new URLSearchParams(location.hash.slice(1)).get('error_description');
  const sb = window.supabase.createClient(url, key);
  let started = false, needPassword = linkType === 'invite' || linkType === 'recovery';

  /* ---------- database ---------- */
  const cache = new Map(), subs = new Map();
  const TABLE = 'crm_docs';
  const rows = c => { if (!cache.has(c)) cache.set(c, new Map()); return cache.get(c); };
  const snap = (id, data) => ({ id, exists: data !== undefined, data: () => data === undefined ? undefined : structuredClone(data) });
  const emit = c => { for (const f of subs.get(c) || []) f(); };
  const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

  // Same contents, whatever order the fields come back in. Used to skip redraws when nothing changed.
  const canon = v => v && typeof v === 'object' ? (Array.isArray(v) ? '[' + v.map(canon) + ']' : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])) + '}') : JSON.stringify(v);
  const same = (x, y) => x.size === y.size && [...x].every(([id, d]) => y.has(id) && canon(d) === canon(y.get(id)));
  const loaded = new Set();
  let pending = 0, writes = 0, missed = false, loading = null;

  // Everything comes in one request, and only the parts that changed are announced.
  async function fetchAll() {
    for (;;) {
      const at = writes, all = new Map([...subs.keys()].map(c => [c, new Map()]));
      for (let from = 0; ; from += 1000) {
        const page = check(await sb.from(TABLE).select('col,id,data').order('col').order('id').range(from, from + 999));
        for (const r of page) all.get(r.col)?.set(r.id, r.data);
        if (page.length < 1000) break;
      }
      if (pending || at !== writes) { await new Promise(r => setTimeout(r, 300)); continue; } // something was saved meanwhile: ask again
      for (const [c, m] of all) { const was = cache.get(c), first = !loaded.has(c); loaded.add(c); cache.set(c, m); if (first || !same(was || new Map(), m)) emit(c); }
      return;
    }
  }
  const loadAll = () => loading ??= new Promise(r => setTimeout(r, 0)).then(fetchAll).finally(() => { loading = null; });
  const refresh = () => loadAll().catch(() => {});
  // Show a change at once; if saving it fails, go back to what the server has.
  async function write(c, change, save) {
    change(rows(c)); emit(c); pending++; writes++;
    try { return await save(); } catch (e) { missed = true; throw e; }
    finally { if (!--pending && missed) { missed = false; refresh(); } }
  }
  function watch(c, cb, onErr) {
    if (!subs.has(c)) subs.set(c, new Set());
    subs.get(c).add(cb);
    loadAll().catch(e => onErr?.(e));
    return () => subs.get(c).delete(cb);
  }
  const split = p => { const i = p.indexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; };
  const clean = d => JSON.parse(JSON.stringify(d));
  const db = {
    collection: c => ({
      onSnapshot: (cb, onErr) => watch(c, () => cb({ docs: [...rows(c)].map(([id, d]) => snap(id, d)), metadata: { fromCache: false } }), onErr),
    }),
    doc: path => {
      const [c, id] = split(path);
      return {
        get: async () => { const r = check(await sb.from(TABLE).select('data').eq('col', c).eq('id', id).maybeSingle()); return snap(id, r?.data); },
        set: d => { const data = clean(d); return write(c, m => m.set(id, data), async () => check(await sb.from(TABLE).upsert({ col: c, id, data, updated_at: new Date().toISOString() }))); },
        update: d => { const p = clean(d); return write(c, m => { if (m.has(id)) m.set(id, { ...m.get(id), ...p }); }, async () => check(await sb.rpc('crm_merge', { p_col: c, p_id: id, p_patch: p }))); },
        delete: () => write(c, m => m.delete(id), async () => check(await sb.from(TABLE).delete().eq('col', c).eq('id', id))),
        onSnapshot: (cb, onErr) => watch(c, () => cb({ ...snap(id, rows(c).get(id)), metadata: { fromCache: false } }), onErr),
      };
    },
  };
  const downloads = { save: async ({ filename, data }) => {
    const a = document.createElement('a'), u = URL.createObjectURL(new Blob([data], { type: 'text/plain' }));
    a.href = u; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000);
  } };

  const COLS = ['deals', 'clients', 'tasks', 'services', 'invoices', 'notes', 'subscriptions'];
  // Load a "Full backup" file. Records with the same id are replaced; nothing is deleted.
  async function importBackup(file) {
    const b = JSON.parse(await file.text());
    b.subscriptions ??= []; // backups made before the Subscriptions tab don't have this list
    if (!COLS.every(c => Array.isArray(b[c]))) throw new Error('That isn’t a CRM backup file.');
    const out = [];
    for (const c of COLS) for (const { id, ...data } of b[c]) { if (!id) throw new Error('A record in that file has no id.'); out.push({ col: c, id: String(id), data }); }
    if (b.settings) out.push({ col: 'config', id: 'settings', data: b.settings });
    for (let i = 0; i < out.length; i += 200) check(await sb.from(TABLE).upsert(out.slice(i, i + 200)));
    await refresh();
    return out.length;
  }
  window.backend = { importBackup, use: async name => ({ db, downloads, user: { can: async () => true } })[name] ?? null };

  /* ---------- login ---------- */
  function signInForm() {
    card('Sign in', `<form id="lf"><label>Email<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn pri">Sign in</button><button type="button" class="btn ghost" id="forgot">Forgot password?</button></form>`);
    if (linkError) msg(linkError);
    $('lf').onsubmit = async e => {
      e.preventDefault(); const f = e.target, b = f.querySelector('.pri'); b.disabled = true; msg('');
      const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      b.disabled = false; if (error) msg(/invalid/i.test(error.message) ? 'Email or password is incorrect.' : error.message);
    };
    $('forgot').onclick = async () => {
      const email = $('lf').email.value.trim(); if (!email) return msg('Type your email first.');
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      msg(error ? error.message : 'If that email has an account, a reset link is on its way.', !error);
    };
  }
  function passwordForm() {
    shell.hidden = true; gate.hidden = false;
    card('Choose a password', `<form id="pf"><label>New password<input name="p" type="password" autocomplete="new-password" minlength="10" required></label>
      <p class="mut">At least 10 characters.</p><button class="btn pri">Save password</button></form>`);
    $('pf').onsubmit = async e => {
      e.preventDefault(); const { error } = await sb.auth.updateUser({ password: e.target.p.value });
      if (error) return msg(error.message);
      needPassword = false; open();
    };
  }
  async function open() {
    if (needPassword) return passwordForm();
    if (started) { gate.hidden = true; shell.hidden = false; return; }
    const { data, error } = await sb.from('crm_members').select('name').maybeSingle();
    if (error || !data) {
      card(error ? 'Couldn’t connect' : 'No access', `<p class="mut">${error ? 'Check your connection and reload.' : 'This account isn’t on the CRM’s member list.'}</p><button class="btn" id="out2">Sign out</button>`);
      $('out2').onclick = () => sb.auth.signOut(); return;
    }
    if (started) return; started = true;
    try { localStorage.setItem('crm-me', data.name); } catch (_) {}
    gate.hidden = true; shell.hidden = false; $('who').textContent = data.name;
    const s = document.createElement('script'); s.src = 'app.js' + version; document.body.append(s);
    sb.channel('crm').on('postgres_changes', { event: '*', schema: 'public', table: TABLE }, p => {
      const r = p.eventType === 'DELETE' ? p.old : p.new; if (!subs.has(r.col)) return;
      if (pending) { missed = true; return; } // our own save is on its way; catch up right after it
      const m = rows(r.col);
      if (p.eventType === 'DELETE') { if (!m.delete(r.id)) return; }
      else if (m.has(r.id) && canon(m.get(r.id)) === canon(r.data)) return; // usually our own change coming back
      else m.set(r.id, r.data);
      emit(r.col);
    }).subscribe();
    // Phones drop the live connection in the background, so catch up on return.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    addEventListener('online', refresh);
  }
  $('signout').onclick = () => sb.auth.signOut({ scope: 'local' });
  // Deferred: calling Supabase inside this callback can deadlock its session lock.
  sb.auth.onAuthStateChange((ev, session) => setTimeout(() => {
    if (ev === 'PASSWORD_RECOVERY') { needPassword = true; passwordForm(); }
    else if (ev === 'SIGNED_OUT') location.replace(location.pathname); // reload so no client data stays on screen
    else if (ev === 'INITIAL_SESSION' || ev === 'SIGNED_IN') { if (session) { if (!started || needPassword) open(); } else signInForm(); }
  }, 0));
})();
