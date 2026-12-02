// ===== Tavla kural motoru =====
// Noktalar 1..24 (dizi indisi 0..23). Pozitif = beyaz pul sayısı, negatif = siyah.
// Beyaz 24'ten 1'e ilerler, evi 1–6; siyah 1'den 24'e ilerler, evi 19–24.
const T = (() => {
  const OPP = { w: 'b', b: 'w' };
  const sgn = (s) => (s === 'w' ? 1 : -1);

  function initialBoard() {
    const p = new Array(24).fill(0);
    p[23] = 2; p[12] = 5; p[7] = 3; p[5] = 5;      // beyaz: 24, 13, 8, 6
    p[0] = -2; p[11] = -5; p[16] = -3; p[18] = -5; // siyah: 1, 12, 17, 19
    return p;
  }

  function newGame(score, target, starter) {
    return {
      pts: initialBoard(), bar: { w: 0, b: 0 }, off: { w: 0, b: 0 },
      turn: starter || null, dice: [], left: [], played: [], start: null,
      phase: starter ? 'roll' : 'opening', opening: { w: 0, b: 0 },
      score: score || { w: 0, b: 0 }, target: target || 5, winner: null, last: null, gameOver: null,
    };
  }

  const clone = (s) => JSON.parse(JSON.stringify(s));
  const count = (pts, i, side) => { const v = pts[i] * sgn(side); return v > 0 ? v : 0; };

  function allHome(pts, bar, side) {
    if (bar[side] > 0) return false;
    for (let i = 0; i < 24; i++) {
      if (count(pts, i, side) === 0) continue;
      if (side === 'w' && i > 5) return false;
      if (side === 'b' && i < 18) return false;
    }
    return true;
  }

  // Tek zarla yapılabilecek hamleler. from: 'bar' ya da 1..24; to: 1..24 ya da 'off'
  function singleMoves(b, side, die) {
    const res = [];
    const opp = OPP[side];
    const open = (i) => count(b.pts, i, opp) < 2;
    if (b.bar[side] > 0) {
      const to = side === 'w' ? 25 - die : die;
      if (open(to - 1)) res.push({ from: 'bar', to, die });
      return res;
    }
    const home = allHome(b.pts, b.bar, side);
    for (let i = 0; i < 24; i++) {
      if (count(b.pts, i, side) === 0) continue;
      const p = i + 1;
      const t = side === 'w' ? p - die : p + die;
      if (t >= 1 && t <= 24) {
        if (open(t - 1)) res.push({ from: p, to: t, die });
      } else if (home) {
        const exact = side === 'w' ? t === 0 : t === 25;
        let ok = exact;
        if (!exact) {
          // Büyük zarla toplama: daha geride pul yoksa
          ok = true;
          if (side === 'w') { for (let j = p + 1; j <= 6; j++) if (count(b.pts, j - 1, side)) ok = false; }
          else { for (let j = p - 1; j >= 19; j--) if (count(b.pts, j - 1, side)) ok = false; }
        }
        if (ok) res.push({ from: p, to: 'off', die });
      }
    }
    return res;
  }

  function applyMove(b, side, m) {
    const n = { pts: b.pts.slice(), bar: { ...b.bar }, off: { ...b.off } };
    const s = sgn(side);
    const opp = OPP[side];
    let hit = false;
    if (m.from === 'bar') n.bar[side]--; else n.pts[m.from - 1] -= s;
    if (m.to === 'off') n.off[side]++;
    else {
      const i = m.to - 1;
      if (count(n.pts, i, opp) === 1) { n.pts[i] = 0; n.bar[opp]++; hit = true; }
      n.pts[i] += s;
    }
    return { board: n, hit };
  }

  const mkey = (m) => `${m.from}>${m.to}:${m.die}`;

  // Kurallara uygun tüm tam hamle dizileri (en çok zarı kullanan; tek zar oynanabiliyorsa büyüğü)
  function sequences(b, side, dice) {
    const out = new Map();
    const rec = (board, left, seq) => {
      let any = false;
      const tried = new Set();
      for (let k = 0; k < left.length; k++) {
        const d = left[k];
        if (tried.has(d)) continue;
        tried.add(d);
        const rest = left.slice(0, k).concat(left.slice(k + 1));
        for (const m of singleMoves(board, side, d)) {
          any = true;
          rec(applyMove(board, side, m).board, rest, seq.concat([m]));
        }
      }
      if (!any) {
        const key = seq.map(mkey).join(',');
        if (!out.has(key)) out.set(key, seq);
      }
    };
    rec(b, dice.slice(), []);
    let list = [...out.values()];
    const max = Math.max(0, ...list.map((x) => x.length));
    list = list.filter((x) => x.length === max);
    if (max === 1 && dice.length === 2 && dice[0] !== dice[1]) {
      const big = Math.max(dice[0], dice[1]);
      const withBig = list.filter((x) => x[0].die === big);
      if (withBig.length) list = withBig;
    }
    return list;
  }

  // Oynanmış adımlardan sonra yapılabilecek bir sonraki adımlar
  function nextSteps(g) {
    if (g.phase !== 'move') return [];
    const seqs = sequences(g.start, g.turn, g.diceAll);
    const k = g.played.length;
    const pk = g.played.map(mkey).join(',');
    const res = new Map();
    for (const s of seqs) {
      if (s.length <= k) continue;
      if (s.slice(0, k).map(mkey).join(',') !== pk) continue;
      res.set(mkey(s[k]), s[k]);
    }
    return [...res.values()];
  }

  const rollDie = () => {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return (a[0] % 6) + 1;
  };

  // Açılış: iki oyuncu birer zar atar, büyük atan başlar ve bu iki zarı oynar
  function openingRoll(g, side, value) {
    const n = clone(g);
    n.opening[side] = value || rollDie();
    if (n.opening.w && n.opening.b) {
      if (n.opening.w === n.opening.b) {
        n.last = { text: `Zarlar eşit (${n.opening.w}), tekrar atılıyor` };
        n.opening = { w: 0, b: 0 };
      } else {
        n.turn = n.opening.w > n.opening.b ? 'w' : 'b';
        return beginMove(n, [n.opening.w, n.opening.b]);
      }
    }
    return n;
  }

  function roll(g, dice) {
    const d = dice || [rollDie(), rollDie()];
    return beginMove(clone(g), d);
  }

  function beginMove(n, d) {
    n.dice = d;
    n.diceAll = d[0] === d[1] ? [d[0], d[0], d[0], d[0]] : [d[0], d[1]];
    n.left = n.diceAll.slice();
    n.played = [];
    n.start = { pts: n.pts.slice(), bar: { ...n.bar }, off: { ...n.off } };
    n.phase = 'move';
    n.hits = 0;
    if (sequences(n.start, n.turn, n.diceAll)[0].length === 0) {
      n.noMove = true; // oynanacak hamle yok
    } else n.noMove = false;
    return n;
  }

  function play(g, m) {
    const legal = nextSteps(g).find((x) => mkey(x) === mkey(m));
    if (!legal) return null;
    const n = clone(g);
    const r = applyMove({ pts: n.pts, bar: n.bar, off: n.off }, n.turn, legal);
    n.pts = r.board.pts; n.bar = r.board.bar; n.off = r.board.off;
    if (r.hit) n.hits++;
    n.played.push(legal);
    const i = n.left.indexOf(legal.die);
    n.left.splice(i, 1);
    if (n.off[n.turn] === 15) finishGame(n);
    return n;
  }

  function undo(g) {
    if (g.phase !== 'move' || !g.played.length) return g;
    let n = clone(g);
    const steps = n.played.slice(0, -1);
    n.pts = n.start.pts.slice(); n.bar = { ...n.start.bar }; n.off = { ...n.start.off };
    n.played = []; n.left = n.diceAll.slice(); n.hits = 0;
    for (const m of steps) n = play(n, m);
    return n;
  }

  // Hamle bitti mi (oynanacak adım kalmadı)
  const turnDone = (g) => g.phase === 'move' && nextSteps(g).length === 0;

  function endTurn(g) {
    const n = clone(g);
    n.last = { side: n.turn, dice: n.dice, moves: n.played, hits: n.hits };
    n.turn = OPP[n.turn];
    n.phase = 'roll';
    n.dice = []; n.left = []; n.played = []; n.start = null; n.diceAll = []; n.noMove = false;
    return n;
  }

  function finishGame(n) {
    const w = n.turn;
    const l = OPP[w];
    const mars = n.off[l] === 0;
    const pts = mars ? 2 : 1;
    n.score = { ...n.score, [w]: n.score[w] + pts };
    n.gameOver = { winner: w, points: pts, mars };
    n.phase = 'over';
    if (n.score[w] >= n.target) n.winner = w;
  }

  function nextGame(g) {
    // Yeni el: önceki eli kazanan başlar
    return newGame(g.score, g.target, g.gameOver ? g.gameOver.winner : null);
  }

  function pip(b, side) {
    let t = b.bar[side] * 25;
    for (let i = 0; i < 24; i++) {
      const c = count(b.pts, i, side);
      if (c) t += c * (side === 'w' ? i + 1 : 24 - i);
    }
    return t;
  }

  // ===== Bilgisayar rakip: her tam diziyi puanlayıp en iyisini seçer =====
  function evaluate(b, side) {
    const opp = OPP[side];
    let e = (pip(b, opp) - pip(b, side)) * 1.0;
    e += b.bar[opp] * 14 + b.off[side] * 4;
    // Açıkta kalan tek pullar (rakibin arkasında pulu varsa tehlikeli)
    for (let i = 0; i < 24; i++) {
      const c = count(b.pts, i, side);
      if (c === 1) {
        let danger = b.bar[opp] > 0;
        for (let j = 0; j < 24 && !danger; j++) {
          if (!count(b.pts, j, opp)) continue;
          if (side === 'w' ? j < i : j > i) danger = true;
        }
        if (danger) {
          const inOppHome = side === 'w' ? i >= 18 : i <= 5;
          e -= inOppHome ? 12 : 8;
        }
      } else if (c >= 2) {
        const myHome = side === 'w' ? i <= 5 : i >= 18;
        const outer = side === 'w' ? i <= 8 : i >= 15;
        e += myHome ? 5 : outer ? 3 : 1;
      }
    }
    return e;
  }

  function aiChoose(g) {
    const seqs = sequences(g.start, g.turn, g.diceAll);
    let best = null;
    let bestE = -Infinity;
    for (const s of seqs) {
      let b = g.start;
      for (const m of s) b = applyMove(b, g.turn, m).board;
      const e = evaluate(b, g.turn) + Math.random() * 0.5;
      if (e > bestE) { bestE = e; best = s; }
    }
    return best || [];
  }

  return { OPP, newGame, openingRoll, roll, play, undo, nextSteps, turnDone, endTurn, nextGame, pip, aiChoose, count, sequences, rollDie };
})();
if (typeof window !== 'undefined') window.T = T;
if (typeof module !== 'undefined') module.exports = T;
