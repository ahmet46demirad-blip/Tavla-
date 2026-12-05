// Tavla: arayüz, bilgisayar rakip, online masa ve sesli sohbet
import { createNet } from './net.js?v=4';
import { createVoice } from './voice.js?v=4';
const T = window.T;
const PARAMS = new URLSearchParams(location.search);
const FAKE = PARAMS.has('test');
const CONFIG = window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey ? window.FIREBASE_CONFIG : null;
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }].concat(window.TURN_SERVERS || []);

const $ = (id) => document.getElementById(id);
const svg = $('board');
const NS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAME = { w: 'Beyaz', b: 'Siyah' };

// ---------- durum ----------
let mode = 'ai';
let g = null;            // oyun durumu
let sel = null;          // seçili kaynak ('bar' ya da nokta no)
let busy = false;        // bilgisayar oynarken
let names = { w: 'Sen', b: 'Bilgisayar' };
let online = { net: null, me: null, code: null, side: null, v: 0, unsubs: [], lobbyUnsub: null, writing: false, pending: null, data: null, voice: null, oppOnline: false };

// ---------- tahta geometrisi (viewBox 1000 x 760) ----------
let W = 1000, H = 760, TOP = 22, BOT = 738, MID = 380, TIP = 300, MAXSHOW = 5;
let LX = 40, RX = 530, PW = 66, BARX = 436, BARW = 94, OFFX = 940, OFFW = 50;
let R = 30;
function setGeom(tall) {
  if (tall) {
    // dikey ekran: tahta aşağı doğru uzar, kenarlar incelir, pullar büyür
    W = 1000; H = 1340; TOP = 22; BOT = H - 22; MID = H / 2;
    LX = 14; PW = 74; BARX = LX + 6 * PW + 4; BARW = 52; RX = BARX + BARW + 4; OFFX = RX + 6 * PW + 6; OFFW = W - OFFX - 6;
    R = 35; TIP = MID - TOP - 40; MAXSHOW = 8;
  } else {
    W = 1000; H = 760; TOP = 22; BOT = 738; MID = 380;
    LX = 40; RX = 530; PW = 66; BARX = 436; BARW = 94; OFFX = 940; OFFW = 50;
    R = 30; TIP = 300; MAXSHOW = 5;
  }
}
const PORTRAIT = { get matches() { return window.innerHeight > window.innerWidth; } };
let wasPortrait = PORTRAIT.matches;
addEventListener('resize', () => { if (PORTRAIT.matches !== wasPortrait) { wasPortrait = PORTRAIT.matches; render(); } });
let flip = false; // siyah oynayan için tahtayı ters çevir

function geom(p) {
  let top = p > 12;
  let x;
  if (p <= 6) x = RX + (5 - (p - 1)) * PW;
  else if (p <= 12) x = LX + (5 - (p - 7)) * PW;
  else if (p <= 18) x = LX + (p - 13) * PW;
  else x = RX + (p - 19) * PW;
  if (flip) top = !top;
  return { x: x + PW / 2, top };
}

function checker(cx, cy, side, extra) {
  const fill = side === 'w' ? 'url(#cw)' : 'url(#cb)';
  const ring = side === 'w' ? '#b9a27a' : '#9c2f22';
  return `<g ${extra || ''}><circle cx="${cx}" cy="${cy + 3}" r="${R}" fill="rgba(0,0,0,.35)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${fill}" stroke="${ring}" stroke-width="3"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${R - 10}" fill="none" stroke="${side === 'w' ? 'rgba(150,120,70,.45)' : 'rgba(200,70,50,.55)'}" stroke-width="2"/></g>`;
}

function pipsDie(x, y, s, v, used, shake) {
  const P = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] }[v] || [];
  const d = s * 0.27;
  return `<g opacity="${used ? 0.35 : 1}" ${shake ? 'class="shake"' : ''} style="transform-origin:${x}px ${y}px"><rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" rx="${s * 0.18}" fill="#fbf6ea" stroke="#cdb991" stroke-width="2"/>` +
    P.map(([a, b]) => `<circle cx="${x + a * d}" cy="${y + b * d}" r="${s * 0.085}" fill="#3a2416"/>`).join('') + '</g>';
}

let shakeNext = false;

function render() {
  setGeom(PORTRAIT.matches);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const legal = g && g.phase === 'move' && canAct() ? T.nextSteps(g) : [];
  const fromSet = new Set(legal.map((m) => String(m.from)));
  const toSet = sel != null ? new Set(legal.filter((m) => String(m.from) === String(sel)).map((m) => String(m.to))) : new Set();

  let h = `<defs>
    <radialGradient id="cw" cx="35%" cy="30%" r="70%"><stop offset="0" stop-color="#fffdf6"/><stop offset="1" stop-color="#e3d3b1"/></radialGradient>
    <radialGradient id="cb" cx="35%" cy="30%" r="70%"><stop offset="0" stop-color="#5c5c5c"/><stop offset="1" stop-color="#111"/></radialGradient>
    <linearGradient id="wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6b3c1c"/><stop offset=".5" stop-color="#7a4522"/><stop offset="1" stop-color="#5a3016"/></linearGradient>
    <linearGradient id="field" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b2312"/><stop offset=".5" stop-color="#46291500"/><stop offset="1" stop-color="#3b2312"/></linearGradient>
    <pattern id="inlay" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M12 2 L22 12 L12 22 L2 12Z" fill="none" stroke="#e8dcc0" stroke-opacity=".35" stroke-width="1.5"/></pattern>
  </defs>`;
  // çerçeve ve sedef kakma
  h += `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#wood)"/>`;
  h += `<rect x="4" y="4" width="${W - 8}" height="${H - 8}" fill="url(#inlay)"/>`;
  h += `<rect x="${LX - 8}" y="${TOP - 4}" width="${6 * PW + 16}" height="${BOT - TOP + 8}" rx="6" fill="#4a2a14"/>`;
  h += `<rect x="${RX - 8}" y="${TOP - 4}" width="${6 * PW + 16}" height="${BOT - TOP + 8}" rx="6" fill="#4a2a14"/>`;
  h += `<rect x="${LX}" y="${TOP}" width="${6 * PW}" height="${BOT - TOP}" fill="#3f2412"/><rect x="${RX}" y="${TOP}" width="${6 * PW}" height="${BOT - TOP}" fill="#3f2412"/>`;
  h += `<rect x="${OFFX - 6}" y="${TOP - 4}" width="${OFFW + 12}" height="${BOT - TOP + 8}" rx="6" fill="#4a2a14"/>`;

  // haneler
  for (let p = 1; p <= 24; p++) {
    const { x, top } = geom(p);
    const tipY = top ? TOP + TIP : BOT - TIP;
    const baseY = top ? TOP : BOT;
    const dark = p % 2 === 0;
    const col = dark ? '#8e2a1f' : '#efe2c4';
    const glow = toSet.has(String(p));
    h += `<g data-pt="${p}"><rect x="${x - PW / 2}" y="${top ? TOP : MID}" width="${PW}" height="${MID - TOP}" fill="transparent"/>` +
      `<path d="M${x - PW / 2 + 3} ${baseY} L${x + PW / 2 - 3} ${baseY} L${x} ${tipY}Z" fill="${col}" stroke="${glow ? '#e0b04a' : 'rgba(0,0,0,.25)'}" stroke-width="${glow ? 5 : 1}"/>`;
    // pullar
    const v = g ? g.pts[p - 1] : 0;
    const n = Math.abs(v);
    const side = v > 0 ? 'w' : 'b';
    const shown = Math.min(n, MAXSHOW);
    for (let k = 0; k < shown; k++) {
      const cy = top ? TOP + R + 2 + k * (2 * R) : BOT - R - 2 - k * (2 * R);
      const isSel = String(sel) === String(p) && k === shown - 1;
      h += checker(x, cy, side, isSel ? 'filter="drop-shadow(0 0 10px #e0b04a)"' : '');
      if (isSel) h += `<circle cx="${x}" cy="${cy}" r="${R + 4}" fill="none" stroke="#e0b04a" stroke-width="5"/>`;
    }
    if (n > MAXSHOW) {
      const cy = top ? TOP + R + 2 + (MAXSHOW - 1) * (2 * R) : BOT - R - 2 - (MAXSHOW - 1) * (2 * R);
      h += `<text x="${x}" y="${cy + 9}" text-anchor="middle" font-size="26" font-weight="700" fill="${side === 'w' ? '#5a3418' : '#f1e6d4'}">${n}</text>`;
    }
    if (fromSet.has(String(p)) && sel == null) {
      const cy = top ? TOP + R + 2 + (shown - 1) * (2 * R) : BOT - R - 2 - (shown - 1) * (2 * R);
      h += `<circle cx="${x}" cy="${cy}" r="${R + 3}" fill="none" stroke="#e0b04a" stroke-opacity=".75" stroke-width="3" stroke-dasharray="6 5"/>`;
    }
    if (glow) {
      const cy = top ? TOP + R + 2 + Math.min(n, MAXSHOW - 1) * (2 * R) : BOT - R - 2 - Math.min(n, MAXSHOW - 1) * (2 * R);
      h += `<circle cx="${x}" cy="${cy}" r="14" fill="#e0b04a" fill-opacity=".9"/>`;
    }
    h += `</g>`;
  }
  // hane numaraları (küçük)
  for (let p = 1; p <= 24; p++) {
    const { x, top } = geom(p);
    h += `<text x="${x}" y="${top ? 16 : H - 4}" text-anchor="middle" font-size="13" fill="#e8d6b0" fill-opacity=".7">${p}</text>`;
  }

  // orta bar (kırık pullar)
  h += `<g data-pt="bar"><rect x="${BARX}" y="${TOP - 4}" width="${BARW}" height="${BOT - TOP + 8}" fill="#5a3016"/>`;
  if (g) {
    for (const side of ['w', 'b']) {
      const n = g.bar[side];
      const mine = (side === 'w') !== flip; // izleyenin tarafı alt yarıda
      for (let k = 0; k < Math.min(n, 4); k++) {
        const cy = mine ? MID + R + 20 + k * (2 * R - 4) : MID - R - 20 - k * (2 * R - 4);
        const isSel = sel === 'bar' && side === g.turn && k === 0;
        h += checker(BARX + BARW / 2, cy, side, isSel ? 'filter="drop-shadow(0 0 10px #e0b04a)"' : '');
        if (isSel) h += `<circle cx="${BARX + BARW / 2}" cy="${cy}" r="${R + 4}" fill="none" stroke="#e0b04a" stroke-width="5"/>`;
      }
      if (n > 4) h += `<text x="${BARX + BARW / 2}" y="${mine ? MID + R + 20 + 4 * (2 * R - 4) : MID - R - 20 - 4 * (2 * R - 4) + 20}" text-anchor="middle" font-size="24" font-weight="700" fill="#f1e6d4">${n}</text>`;
    }
    if (fromSet.has('bar') && sel == null) {
      const mine = (g.turn === 'w') !== flip;
      h += `<circle cx="${BARX + BARW / 2}" cy="${mine ? MID + R + 20 : MID - R - 20}" r="${R + 3}" fill="none" stroke="#e0b04a" stroke-width="3" stroke-dasharray="6 5"/>`;
    }
  }
  h += `</g>`;

  // toplama bölmesi
  const offGlow = toSet.has('off');
  h += `<g data-pt="off"><rect x="${OFFX}" y="${TOP}" width="${OFFW}" height="${BOT - TOP}" fill="${offGlow ? '#6d4a1e' : '#3f2412'}" stroke="${offGlow ? '#e0b04a' : 'none'}" stroke-width="4"/>`;
  if (g) {
    for (const side of ['w', 'b']) {
      const n = g.off[side];
      const mine = (side === 'w') !== flip;
      for (let k = 0; k < n; k++) {
        const y = mine ? BOT - 8 - k * 17 : TOP + 8 + k * 17;
        h += `<rect x="${OFFX + 5}" y="${y - (mine ? 14 : 0)}" width="${OFFW - 10}" height="14" rx="3" fill="${side === 'w' ? '#efe2c4' : '#1b1b1b'}" stroke="${side === 'w' ? '#b9a27a' : '#9c2f22'}" stroke-width="2"/>`;
      }
    }
  }
  h += `</g>`;

  // zarlar
  if (g) {
    if (g.phase === 'opening') {
      if (g.opening.w) h += pipsDie(RX + 3 * PW + ((flip ? -1 : 1) * 0), MID, H > 1000 ? 100 : 70, g.opening.w, false, false) + `<text x="${RX + 3 * PW}" y="${MID + (H > 1000 ? 80 : 62)}" text-anchor="middle" font-size="18" fill="#f1e6d4">Beyaz</text>`;
      if (g.opening.b) h += pipsDie(LX + 3 * PW, MID, H > 1000 ? 100 : 70, g.opening.b, false, false) + `<text x="${LX + 3 * PW}" y="${MID + (H > 1000 ? 80 : 62)}" text-anchor="middle" font-size="18" fill="#f1e6d4">Siyah</text>`;
    } else if (g.dice.length) {
      const cx = ((g.turn === 'w') !== flip) ? RX + 3 * PW : LX + 3 * PW;
      const dbl = g.dice[0] === g.dice[1];
      const vals = dbl ? [g.dice[0], g.dice[0]] : g.dice;
      vals.forEach((v, i) => {
        const usedCount = dbl ? (4 - g.left.length) : 0;
        const used = dbl ? usedCount >= (i + 1) * 2 : !g.left.includes(v) || (g.dice[0] === g.dice[1]);
        h += pipsDie(cx - (H > 1000 ? 62 : 45) + i * (H > 1000 ? 124 : 90), MID, H > 1000 ? 104 : 72, v, dbl ? usedCount > i * 2 + 1 : used, shakeNext);
      });
      if (dbl) h += `<text x="${cx}" y="${MID + (H > 1000 ? 84 : 66)}" text-anchor="middle" font-size="18" fill="#f1e6d4">Çift: ${g.left.length} hamle kaldı</text>`;
    }
  }
  svg.innerHTML = h;
  shakeNext = false;
  renderPanel(legal);
}

// ---------- panel ----------
function canAct() {
  if (!g || busy) return false;
  if (mode === 'ai') return g.turn === 'w';
  if (mode === 'local') return true;
  if (mode === 'online') return !!online.side && g.turn === online.side && bothSeated();
  return false;
}
const bothSeated = () => !!(online.data && online.data.w && online.data.b);

function renderPanel(legal) {
  $('nW').textContent = names.w; $('nB').textContent = names.b;
  if (g) {
    $('mW').textContent = `Yol ${T.pip(g, 'w')} · ${g.off.w} toplandı`;
    $('mB').textContent = `Yol ${T.pip(g, 'b')} · ${g.off.b} toplandı`;
    $('score').innerHTML = `${g.score.b} – ${g.score.w}<small>${g.target} sayıda biter</small>`;
    $('pW').classList.toggle('turn', g.turn === 'w' && g.phase !== 'over');
    $('pB').classList.toggle('turn', g.turn === 'b' && g.phase !== 'over');
  }
  const rb = $('rollBtn'), ub = $('undoBtn'), db = $('doneBtn');
  let status = '';
  rb.hidden = ub.hidden = db.hidden = true;
  if (!g) { $('status').textContent = ''; return; }
  const me = mode === 'online' ? online.side : null;
  if (mode === 'online' && !bothSeated()) status = 'Rakip bekleniyor. Masa kodunu arkadaşına gönder.';
  else if (g.phase === 'opening') {
    const need = mode === 'ai' ? (g.opening.w ? null : 'w') : mode === 'online' ? (g.opening[me] ? null : me) : (!g.opening.w ? 'w' : !g.opening.b ? 'b' : null);
    if (need) { rb.hidden = false; rb.textContent = mode === 'local' ? `${NAME[need]}: başlangıç zarı` : 'Başlangıç zarını at'; }
    status = g.last && g.last.text ? g.last.text : 'Büyük zarı atan başlar.';
    if (mode === 'online' && !need) status = 'Rakibin başlangıç zarı bekleniyor.';
  } else if (g.phase === 'roll') {
    if (canAct()) { rb.hidden = false; rb.textContent = 'Zar at'; status = mode === 'local' ? `Sıra ${NAME[g.turn]}da.` : 'Sıra sende, zar at.'; }
    else status = mode === 'ai' ? 'Bilgisayar oynuyor…' : `Sıra ${esc(names[g.turn])}da.`;
  } else if (g.phase === 'move') {
    if (canAct()) {
      ub.hidden = false; ub.disabled = !g.played.length;
      db.hidden = false;
      const done = legal.length === 0;
      db.disabled = !done;
      db.textContent = g.noMove ? 'Sırayı geç' : 'Hamleyi bitir';
      status = g.noMove ? 'Oynanacak hamle yok.' : done ? 'Hamlen tamam. Bitir ya da geri al.' : sel != null ? 'Altın noktalı haneye dokun.' : 'Oynamak istediğin pula dokun.';
    } else status = mode === 'ai' ? 'Bilgisayar oynuyor…' : `${esc(names[g.turn])} oynuyor…`;
  }
  $('status').textContent = status;
  // oyun sonu
  const ov = $('over');
  if (g.phase === 'over') {
    const w = g.gameOver.winner;
    ov.hidden = false;
    $('overTitle').textContent = g.winner ? `${names[w]} maçı kazandı!` : `${names[w]} eli kazandı`;
    $('overText').textContent = `${g.gameOver.mars ? 'Mars! ' : ''}+${g.gameOver.points} sayı · Skor ${g.score.b} – ${g.score.w}`;
    $('overBtn').textContent = g.winner ? 'Yeni maç' : 'Sonraki el';
  } else ov.hidden = true;
}

// ---------- hamleler ----------
function setState(n, opts) {
  g = n;
  sel = null;
  if (mode !== 'online') store.set('tavla-' + mode, JSON.stringify({ g, names }));
  render();
  if (mode === 'online' && !(opts && opts.remote)) pushOnline();
}

svg.addEventListener('click', (e) => {
  const el = e.target.closest('[data-pt]');
  if (!el || !g || g.phase !== 'move' || !canAct()) return;
  const pt = el.dataset.pt;
  const legal = T.nextSteps(g);
  if (sel != null) {
    const m = legal.find((x) => String(x.from) === String(sel) && String(x.to) === pt);
    if (m) { setState(T.play(g, m)); autoSelect(); return; }
  }
  if (legal.some((x) => String(x.from) === pt)) {
    sel = sel != null && String(sel) === pt ? null : (pt === 'bar' ? 'bar' : Number(pt));
    // tek hedef varsa doğrudan oyna
    const ds = legal.filter((x) => String(x.from) === String(sel));
    const uniq = new Set(ds.map((x) => String(x.to)));
    if (sel != null && uniq.size === 1 && e.detail === 2) { setState(T.play(g, ds[0])); return; }
    render();
  } else { sel = null; render(); }
});

// Kırık pul varsa otomatik seç
function autoSelect() {
  if (!g || g.phase !== 'move' || !canAct()) return;
  const legal = T.nextSteps(g);
  if (legal.length && legal.every((m) => m.from === 'bar')) { sel = 'bar'; render(); }
}

function sound() {
  try {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    const ctx = sound.ctx || (sound.ctx = new A());
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator(), gn = ctx.createGain();
      o.type = 'square'; o.frequency.value = 180 + Math.random() * 260;
      const t = ctx.currentTime + i * 0.07;
      gn.gain.setValueAtTime(0.06, t); gn.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      o.connect(gn).connect(ctx.destination); o.start(t); o.stop(t + 0.07);
    }
  } catch (e) {}
}

$('rollBtn').addEventListener('click', () => {
  if (!g) return;
  sound();
  shakeNext = true;
  if (g.phase === 'opening') {
    const side = mode === 'online' ? online.side : mode === 'ai' ? 'w' : (!g.opening.w ? 'w' : 'b');
    let n = T.openingRoll(g, side);
    if (mode === 'ai' && n.phase === 'opening' && !n.opening.b) n = T.openingRoll(n, 'b');
    setState(n);
    afterChange();
    return;
  }
  if (g.phase === 'roll' && canAct()) { setState(T.roll(g)); autoSelect(); }
});
$('undoBtn').addEventListener('click', () => { if (g && canAct()) { setState(T.undo(g)); autoSelect(); } });
$('doneBtn').addEventListener('click', () => {
  if (!g || !canAct() || g.phase !== 'move' || T.nextSteps(g).length) return;
  setState(T.endTurn(g));
  afterChange();
});
$('overBtn').addEventListener('click', () => {
  if (!g || g.phase !== 'over') return;
  setState(g.winner ? T.newGame(null, 5, null) : T.nextGame(g));
  afterChange();
});

function afterChange() {
  if (mode === 'ai') aiLoop();
  else autoSelect();
}

async function aiLoop() {
  if (mode !== 'ai' || busy || !g) return;
  if (g.phase === 'opening') {
    if (g.opening.w && !g.opening.b) { setState(T.openingRoll(g, 'b')); }
    if (g.phase === 'opening') { render(); return; }
  }
  if (g.turn !== 'b' || g.phase === 'over') { autoSelect(); return; }
  busy = true; render();
  const myMode = mode;
  await sleep(700);
  if (mode !== myMode) { busy = false; return; }
  let n = g.phase === 'roll' ? (shakeNext = true, T.roll(g)) : g;
  g = n; render(); await sleep(800);
  const seq = T.aiChoose(g);
  for (const m of seq) {
    if (mode !== myMode) { busy = false; return; }
    g = T.play(g, m); render(); await sleep(520);
    if (g.phase === 'over') break;
  }
  busy = false;
  if (g.phase !== 'over') g = T.endTurn(g);
  setState(g);
  autoSelect();
}

// ---------- modlar ----------
function setMode(m) {
  mode = m;
  document.querySelectorAll('.modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  $('lobby').hidden = m !== 'online' || !!online.code;
  $('tableBox').hidden = m !== 'online' || !online.code;
  $('chatBox').hidden = m !== 'online' || !online.code;
  busy = false;
  flip = m === 'online' && online.side === 'b';
  if (m === 'online') {
    if (online.code) { render(); return; }
    g = null; names = { w: 'Beyaz', b: 'Siyah' }; render(); startLobby(); return;
  }
  let saved = null;
  try { saved = JSON.parse(store.get('tavla-' + m) || 'null'); } catch (e) {}
  names = m === 'ai' ? { w: 'Sen', b: 'Bilgisayar' } : { w: 'Beyaz', b: 'Siyah' };
  g = saved && saved.g && saved.g.pts ? saved.g : T.newGame(null, 5, null);
  render();
  afterChange();
}
document.querySelectorAll('.modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

// ---------- online (Firebase) ----------
const myNick = () => ($('nick').value.trim() || 'Oyuncu').slice(0, 16);
$('nick').value = store.get('tavla-nick') || '';
$('nick').addEventListener('change', () => store.set('tavla-nick', $('nick').value.trim()));

let netPromise = null;
function getNet() {
  if (!CONFIG && !FAKE) return Promise.resolve(null);
  if (!netPromise) netPromise = createNet(CONFIG, FAKE).then((n) => { online.net = n; online.me = n.uid; return n; }).catch((e) => { console.error(e); netPromise = null; return null; });
  return netPromise;
}

async function startLobby() {
  const note = $('onlineNote');
  note.textContent = 'Bağlanıyor…';
  const net = await getNet();
  if (!net) {
    $('tables').innerHTML = '';
    note.textContent = CONFIG || FAKE ? 'Sunucuya bağlanılamadı. İnternet bağlantını kontrol edip sayfayı yenile.' : 'Online oyun henüz ayarlanmadı.';
    return;
  }
  $('create').disabled = $('join').disabled = false;
  note.textContent = 'Masa aç, sonra "Arkadaşını davet et" ile bağlantıyı gönder. Arkadaşın bağlantıya dokununca doğrudan masaya gelir.';
  if (online.lobbyUnsub) return;
  online.lobbyUnsub = net.onWaiting((list) => {
    const now = Date.now();
    list = list.filter((t) => t && t.code && now - (t.at || 0) < 2 * 3600e3 && t.w !== online.me).sort((a, b) => b.at - a.at).slice(0, 12);
    const box = $('tables');
    box.innerHTML = '';
    if (!list.length) { box.innerHTML = '<p class="note">Şu an rakip bekleyen masa yok. Sen bir masa aç.</p>'; return; }
    for (const t of list) {
      const b = document.createElement('button');
      const a = document.createElement('span'); a.textContent = String(t.wn || 'Oyuncu');
      const c = document.createElement('span'); c.textContent = String(t.code); c.style.color = 'var(--gold)'; c.style.fontWeight = '700';
      b.append(a, c);
      b.addEventListener('click', () => joinTable(String(t.code)));
      box.append(b);
    }
  }, () => { $('tables').innerHTML = '<p class="note">Masalar yüklenemedi.</p>'; });
}

function newCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const r = new Uint32Array(5); crypto.getRandomValues(r);
  return Array.from(r, (x) => A[x % A.length]).join('');
}

$('create').addEventListener('click', async () => {
  const net = await getNet(); if (!net) return;
  store.set('tavla-nick', $('nick').value.trim());
  const code = newCode();
  try {
    await net.set('tables/' + code, {
      code, status: 'waiting', at: Date.now(), wn: myNick(),
      players: { w: online.me, wn: myNick() },
      game: { s: JSON.stringify(T.newGame(null, 5, null)), v: 1 },
    });
    enterTable(code, 'w');
  } catch (e) { $('onlineNote').textContent = 'Masa açılamadı. Bağlantını kontrol et.'; }
});

$('join').addEventListener('click', () => {
  const code = $('joinCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length >= 4) joinTable(code);
});

async function joinTable(code) {
  const net = await getNet(); if (!net) return;
  store.set('tavla-nick', $('nick').value.trim());
  try {
    const p = await net.get(`tables/${code}/players`);
    if (!p) { $('onlineNote').textContent = 'Bu kodla masa bulunamadı.'; setMode('online'); return; }
    if (p.w === online.me) return enterTable(code, 'w');
    if (p.b === online.me) return enterTable(code, 'b');
    if (p.b) { $('onlineNote').textContent = 'Bu masa dolu.'; setMode('online'); return; }
    await net.update(`tables/${code}/players`, { b: online.me, bn: myNick() });
    await net.update(`tables/${code}`, { status: 'playing', at: Date.now() });
    enterTable(code, 'b');
  } catch (e) { $('onlineNote').textContent = 'Masaya katılınamadı.'; }
}

function leaveListeners() {
  online.unsubs.forEach((u) => { try { u(); } catch (e) {} });
  online.unsubs = [];
  if (online.voice) { online.voice.destroy(); online.voice = null; }
  updateVoiceUi('', { on: false, muted: false });
}

function enterTable(code, side) {
  const net = online.net;
  leaveListeners();
  online.code = code; online.side = side; online.v = 0; online.data = null;
  store.set('tavla-table', JSON.stringify({ code, side }));
  history.replaceState(null, '', location.pathname + '?masa=' + code + (FAKE ? '&test' : ''));
  flip = side === 'b';
  $('tableCode').textContent = code;
  const link = inviteLink();
  $('wa').href = 'https://wa.me/?text=' + encodeURIComponent('Benimle sesli tavla oyna! Masa kodu: ' + code + '\n' + link);
  setMode('online');
  const base = 'tables/' + code;
  online.unsubs.push(net.onValue(base + '/players', (p) => {
    if (!p) { $('tableNote').textContent = 'Bu masa artık yok.'; return; }
    online.data = p;
    names = { w: p.wn || 'Beyaz', b: p.bn || 'Rakip bekleniyor' };
    tableNote();
    render();
  }));
  online.unsubs.push(net.onValue(base + '/game', (gm) => {
    if (!gm || !gm.s) return;
    if (!online.writing && (gm.v || 0) >= online.v) {
      online.v = gm.v || 0;
      try { g = JSON.parse(gm.s); } catch (e) { return; }
      sel = null;
      render();
      autoSelect();
    }
  }));
  $('msgs').innerHTML = '';
  online.unsubs.push(net.onChildAdded(base + '/chat', (_k, m) => {
    if (!m) return;
    const d = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = (m.s === online.side ? 'Sen' : (names[m.s] || 'Rakip')) + ': ';
    d.append(b, document.createTextNode(String(m.t || '').slice(0, 140)));
    $('msgs').append(d);
    $('msgs').scrollTop = $('msgs').scrollHeight;
  }));
  net.presence(`${base}/online/${side}`).catch(() => {});
  online.unsubs.push(net.onValue(`${base}/online`, (o) => {
    online.oppOnline = !!(o && o[side === 'w' ? 'b' : 'w']);
    tableNote();
  }));
  online.voice = createVoice({ net, base: base + '/rtc', side, iceServers: ICE, audio: $('remoteAudio'), onStatus: updateVoiceUi });
}

function tableNote() {
  const p = online.data;
  if (!p) return;
  const opp = online.side === 'w' ? 'b' : 'w';
  const el = $('tableNote');
  el.innerHTML = '';
  const dot = document.createElement('span'); dot.className = 'dot' + (online.oppOnline ? ' on' : '');
  const txt = !p[opp] ? 'Rakip bekleniyor. Davet bağlantısını gönder.' :
    `${names[opp]} ${online.oppOnline ? 'masada' : 'şu an bağlı değil'} · Sen ${online.side === 'w' ? 'beyazsın' : 'siyahsın'}`;
  el.append(dot, document.createTextNode(txt));
}

const inviteLink = () => location.origin + location.pathname + '?masa=' + online.code + (FAKE ? '&test' : '');

$('share').addEventListener('click', async () => {
  const url = inviteLink();
  const text = 'Benimle sesli tavla oyna! Masa kodu: ' + online.code;
  if (window.ReactNativeWebView) { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'share', text, url })); return; } // Android uygulaması
  try {
    if (navigator.share) { await navigator.share({ title: 'Tavla', text, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + '\n' + url); $('share').textContent = 'Bağlantı kopyalandı'; setTimeout(() => ($('share').textContent = 'Arkadaşını davet et'), 1800); } catch (e) {}
});

// Tek seferde tek yazma; arada gelenler birleştirilir
async function pushOnline() {
  if (!online.net || !online.code) return;
  online.v += 1;
  online.pending = { s: JSON.stringify(g), v: online.v };
  if (online.writing) return;
  online.writing = true;
  while (online.pending) {
    const p = online.pending; online.pending = null;
    try {
      await online.net.set(`tables/${online.code}/game`, p);
      if (g && g.winner) online.net.update(`tables/${online.code}`, { status: 'done' });
    } catch (e) { $('tableNote').textContent = 'Hamle gönderilemedi, bağlantını kontrol et.'; }
  }
  online.writing = false;
}

$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = $('chatIn').value.trim();
  if (!t || !online.net || !online.code) return;
  $('chatIn').value = '';
  online.net.push(`tables/${online.code}/chat`, { s: online.side, t: t.slice(0, 140), at: Date.now() });
});

$('leave').addEventListener('click', () => {
  if (online.net && online.code) online.net.remove(`tables/${online.code}/online/${online.side}`);
  leaveListeners();
  online.code = null; online.side = null; online.data = null;
  store.set('tavla-table', '');
  history.replaceState(null, '', location.pathname + (FAKE ? '?test' : ''));
  setMode('online');
});

// ---------- sesli sohbet arayüzü ----------
function updateVoiceUi(text, st) {
  $('voiceStatus').textContent = text || '';
  const mb = $('micBtn');
  mb.classList.toggle('danger', st.on);
  mb.querySelector('span').textContent = st.on ? 'Sesli sohbeti kapat' : 'Sesli sohbeti aç';
  $('muteBtn').hidden = !st.on;
  $('muteBtn').textContent = st.muted ? 'Mikrofonu aç' : 'Sessize al';
}
$('micBtn').addEventListener('click', async () => {
  const v = online.voice; if (!v) return;
  if (v.on) await v.disable(); else await v.enable();
});
$('muteBtn').addEventListener('click', () => online.voice && online.voice.toggleMute());

window.__tavla = { get g() { return g; }, get mode() { return mode; }, get online() { return online; } }; // test için

// ---------- açılış: davet bağlantısı ya da önceki masa ----------
(async () => {
  setMode('ai');
  const code = (PARAMS.get('masa') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let last = null;
  try { last = JSON.parse(store.get('tavla-table') || 'null'); } catch (e) {}
  if (code) {
    setMode('online');
    joinTable(code); // masadaki oyuncu kaydına göre beyaz/siyah ya da yeni oyuncu
  } else if (last && last.code) {
    joinTable(last.code);
  }
})();
