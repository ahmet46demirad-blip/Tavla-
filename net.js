// Ağ katmanı: Firebase Realtime Database (gerçek) ya da aynı tarayıcıda çalışan sahte veritabanı (test).
const FB = 'https://www.gstatic.com/firebasejs/10.14.1/';

export async function createNet(config, fake) {
  return fake ? fakeNet() : firebaseNet(config);
}

async function firebaseNet(config) {
  const [{ initializeApp }, A, D] = await Promise.all([
    import(FB + 'firebase-app.js'),
    import(FB + 'firebase-auth.js'),
    import(FB + 'firebase-database.js'),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  const cred = await A.signInAnonymously(auth);
  const db = D.getDatabase(app);
  const r = (p) => D.ref(db, p);
  return {
    uid: cred.user.uid,
    async get(p) { const s = await D.get(r(p)); return s.exists() ? s.val() : null; },
    set: (p, v) => D.set(r(p), v),
    update: (p, v) => D.update(r(p), v),
    remove: (p) => D.remove(r(p)),
    push(p, v) { const k = D.push(r(p)); D.set(k, v); return k.key; },
    onValue(p, cb, err) { return D.onValue(r(p), (s) => cb(s.exists() ? s.val() : null), err); },
    onChildAdded(p, cb) { return D.onChildAdded(r(p), (s) => cb(s.key, s.val())); },
    onWaiting(cb, err) {
      const q = D.query(r('tables'), D.orderByChild('status'), D.equalTo('waiting'));
      return D.onValue(q, (s) => cb(Object.values(s.val() || {})), err);
    },
    async presence(p) {
      await D.onDisconnect(r(p)).remove();
      await D.set(r(p), true);
    },
    onConnected(cb) { return D.onValue(r('.info/connected'), (s) => cb(!!s.val())); },
  };
}

// ---------- test için sahte veritabanı (localStorage + BroadcastChannel) ----------
function fakeNet() {
  const KEY = 'fakedb';
  const ch = new BroadcastChannel('fakedb');
  const listeners = new Set();
  let tree;
  try { tree = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { tree = {}; }
  const parts = (p) => p.split('/').filter(Boolean);
  const at = (t, p) => parts(p).reduce((o, k) => (o == null ? null : o[k] ?? null), t);
  const put = (t, p, v) => {
    const ks = parts(p);
    let o = t;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]] ??= {};
    if (v === null || v === undefined) delete o[ks[ks.length - 1]];
    else o[ks[ks.length - 1]] = JSON.parse(JSON.stringify(v));
  };
  const notify = () => { for (const l of listeners) l(); };
  const apply = (ops) => { for (const [p, v] of ops) put(tree, p, v); try { localStorage.setItem(KEY, JSON.stringify(tree)); } catch {} };
  ch.onmessage = (e) => { apply(e.data); notify(); };
  const commit = (ops) => { apply(ops); ch.postMessage(ops); setTimeout(notify, 0); };
  let uid = sessionStorage.getItem('fakeuid');
  if (!uid) { uid = 'u' + Math.random().toString(36).slice(2, 9); sessionStorage.setItem('fakeuid', uid); }
  let n = 0;
  const pushId = () => Date.now().toString(36) + (n++).toString(36).padStart(3, '0') + Math.random().toString(36).slice(2, 5);
  const watch = (fn) => { listeners.add(fn); setTimeout(fn, 0); return () => listeners.delete(fn); };
  const net = {
    uid,
    async get(p) { const v = at(tree, p); return v == null ? null : JSON.parse(JSON.stringify(v)); },
    async set(p, v) { commit([[p, v]]); },
    async update(p, v) { commit(Object.entries(v).map(([k, x]) => [p + '/' + k, x])); },
    async remove(p) { commit([[p, null]]); },
    push(p, v) { const k = pushId(); commit([[p + '/' + k, v]]); return k; },
    onValue(p, cb) {
      let last;
      return watch(() => { const v = at(tree, p); const s = JSON.stringify(v); if (s !== last) { last = s; cb(v == null ? null : JSON.parse(s)); } });
    },
    onChildAdded(p, cb) {
      const seen = new Set();
      return watch(() => { const v = at(tree, p) || {}; for (const k of Object.keys(v).sort()) if (!seen.has(k)) { seen.add(k); cb(k, JSON.parse(JSON.stringify(v[k]))); } });
    },
    onWaiting(cb) {
      let last;
      return watch(() => { const v = Object.values(tree.tables || {}).filter((x) => x.status === 'waiting'); const s = JSON.stringify(v); if (s !== last) { last = s; cb(JSON.parse(s)); } });
    },
    async presence(p) { await net.set(p, true); },
    onConnected(cb) { setTimeout(() => cb(true), 0); return () => {}; },
  };
  return net;
}
