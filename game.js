// ================================================================
//  GIN RUMMY — PewPlay
//  @bg #123a2a
//  @accent #e8b64a
//  @files art.js cards.js
//  Gin Rummy contro la CPU: pesca dal mazzo o dagli scarti, forma
//  combinazioni (tris/poker e scale dello stesso seme), bussa con
//  10 punti o meno di carte spaiate, oppure fai Gin. Partita a 100.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art, C = window.Cards;
  const GAME_ID = 'gin-rummy';
  const FELT = '#1e5a40', BACK = '#1d3f8a';
  const TARGETS = [50, 100, 150];
  const LEVELS = ['Easy', 'Normal', 'Sharp'];

  let target = 1, level = 1, frozen = false, auto = false;
  let G = null, geo = {}, BTN = [], handRects = [];

  const val = c => Math.min(10, c.r);
  const key = c => c.s * 13 + c.r;
  // ── COMBINAZIONI ────────────────────────────────
  function allMelds(hand) {
    const out = [];
    for (let r = 1; r <= 13; r++) { const same = hand.filter(c => c.r === r); if (same.length >= 3) { out.push(same.slice()); if (same.length === 4) for (let k = 0; k < 4; k++) out.push(same.filter((_, i) => i !== k)); } }
    for (let s = 0; s < 4; s++) {
      const cs = hand.filter(c => c.s === s).sort((a, b) => a.r - b.r);
      for (let i = 0; i < cs.length; i++) { const run = [cs[i]]; for (let j = i + 1; j < cs.length && cs[j].r === run[run.length - 1].r + 1; j++) { run.push(cs[j]); if (run.length >= 3) out.push(run.slice()); } }
    }
    return out;
  }
  const memo = new Map();
  function best(hand) {
    const sig = hand.map(key).sort((a, b) => a - b).join(',');
    const m0 = memo.get(sig);
    if (m0) { const byKey = new Map(hand.map(c => [key(c), c])); return { dw: m0.dw, melds: m0.melds.map(m => m.map(k => byKey.get(k))), dead: m0.dead.map(k => byKey.get(k)) }; }
    const r = bestRaw(hand);
    if (memo.size > 5000) memo.clear();
    memo.set(sig, { dw: r.dw, melds: r.melds.map(m => m.map(key)), dead: r.dead.map(key) });
    return r;
  }
  function bestRaw(hand) {
    // ricerca della disposizione con meno punti spaiati
    const melds = allMelds(hand);
    let bestDw = Infinity, bestSet = [];
    const rec = (i, used, chosen) => {
      if (i === melds.length) { const dw = hand.filter(c => !used.has(c)).reduce((s, c) => s + val(c), 0); if (dw < bestDw) { bestDw = dw; bestSet = chosen.slice(); } return; }
      const m = melds[i];
      if (m.every(c => !used.has(c))) { m.forEach(c => used.add(c)); chosen.push(m); rec(i + 1, used, chosen); chosen.pop(); m.forEach(c => used.delete(c)); }
      rec(i + 1, used, chosen);
    };
    rec(0, new Set(), []);
    const inM = new Set(bestSet.flat());
    return { dw: bestDw, melds: bestSet, dead: hand.filter(c => !inM.has(c)).sort((a, b) => a.r - b.r || a.s - b.s) };
  }
  function bestDiscard(hand) { let b = null; for (const c of hand) { const r = best(hand.filter(x => x !== c)); if (!b || r.dw < b.dw || (r.dw === b.dw && val(c) > val(b.c))) b = { c, dw: r.dw }; } return b; }

  // ── PARTITA ─────────────────────────────────────
  function deck() { const d = []; for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++) d.push({ r, s }); return PP.shuffle(d); }
  function newHand() {
    const d = deck();
    G.hands = [d.splice(0, 10), d.splice(0, 10)]; G.stock = d; G.discard = [G.stock.pop()];
    G.turn = G.dealer === 0 ? 1 : 0; G.phase = 'draw'; G.knockMode = false; G.end = null; G.cpuT = 1.2; G.firstTurn = true;
    G.dealer = 1 - G.dealer; sortHand();
  }
  function newGame() { G = { score: [0, 0], hands: [[], []], stock: [], discard: [], dealer: 1, handsPlayed: 0, wins: [0, 0], msg: '', msgT: 0 }; newHand(); }
  function prep() { newGame(); }
  function start() { prep(); store.set('played', store.get('played', 0) + 1); }
  function say(t, c = '#fff', d = 1.5) { G.msg = t; G.msgT = d; G.msgCol = c; }
  function sortHand() {
    // mano del giocatore ordinata per combinazioni e poi carte spaiate
    const h = G.hands[0], b = best(h);
    G.hands[0] = b.melds.flatMap(m => m.slice().sort((x, y) => x.r - y.r)).concat(b.dead);
    G.meldCount = b.melds.map(m => m.length);
  }
  function drawFrom(who, src) {
    if (src === 'stock' && !G.stock.length) return;
    const c = src === 'stock' ? G.stock.pop() : G.discard.pop();
    G.hands[who].push(c); G.phase = 'discard'; G.drawnFrom = src; G.drawn = c;
    sfx.noise(0.05, 0.06, 2400);
    G.anim = { c, from: src === 'stock' ? geo.stock : geo.disc, to: who, t: 0, open: src !== 'stock' || who === 0 };
    if (who === 0) sortHand();
  }
  function discard(who, c, knock) {
    const h = G.hands[who]; h.splice(h.indexOf(c), 1);
    if (knock) { G.discard.push(c); return doKnock(who); }
    G.discard.push(c); G.phase = 'draw'; G.turn = 1 - who; G.cpuT = 1.1; G.firstTurn = false;
    sfx.noise(0.05, 0.05, 1800);
    G.anim = { c, from: who === 0 ? null : geo.cpuHand, toDisc: true, t: 0, open: true };
    if (who === 0) sortHand();
    if (G.stock.length <= 2) { G.end = { draw: true }; G.phase = 'end'; say('No cards left: hand is a draw', '#ffe0a0', 2); }
  }
  function doKnock(who) {
    const opp = 1 - who, k = best(G.hands[who]), d = best(G.hands[opp]);
    const gin = k.dw === 0;
    // il difensore attacca le sue carte spaiate alle combinazioni di chi bussa (non dopo un Gin)
    let dead = d.dead.slice(), laid = [];
    if (!gin) {
      const melds = k.melds.map(m => m.slice());
      let changed = true;
      while (changed) {
        changed = false;
        for (const c of dead) for (const m of melds) {
          const isSet = m.every(x => x.r === m[0].r);
          const fits = isSet ? c.r === m[0].r : c.s === m[0].s && (c.r === Math.min(...m.map(x => x.r)) - 1 || c.r === Math.max(...m.map(x => x.r)) + 1);
          if (fits) { m.push(c); laid.push(c); dead = dead.filter(x => x !== c); changed = true; break; }
        }
      }
    }
    const ddw = dead.reduce((s, c) => s + val(c), 0);
    let winner, pts, kind;
    if (gin) { winner = who; pts = ddw + 25; kind = 'Gin'; }
    else if (ddw <= k.dw) { winner = opp; pts = k.dw - ddw + 25; kind = 'Undercut'; }
    else { winner = who; pts = ddw - k.dw; kind = 'Knock'; }
    G.score[winner] += pts; G.wins[winner]++; G.handsPlayed++;
    G.end = { who, kind, winner, pts, k, d, laid, ddw }; G.phase = 'end';
    winner === 0 ? sfx.win() : sfx.lose();
    say(`${kind}! ${winner === 0 ? 'You' : 'CPU'} +${pts}`, winner === 0 ? '#ffe08a' : '#ffb0a0', 2.4);
  }
  function nextHand() {
    if (G.score[0] >= TARGETS[target] || G.score[1] >= TARGETS[target]) return finish();
    G.handsPlayed += G.end && G.end.draw ? 0 : 0; newHand();
  }
  function finish() {
    G.over = true;
    const won = G.score[0] > G.score[1];
    if (won) store.set('wins', store.get('wins', 0) + 1);
    // bonus partita: 100 + 20 per mano vinta (come nel punteggio tradizionale)
    const bonus = won ? 100 + G.wins[0] * 20 : 0;
    PP.game.overDelay = 200;
    PP.result({ title: won ? 'You win the game!' : 'The CPU wins the game', score: `${G.score[0]}–${G.score[1]}`, label: 'final score', record: false, stats: [{ label: 'Hands won', value: `${G.wins[0]}/${G.handsPlayed}` }, { label: 'Game bonus', value: bonus }] });
  }

  // ── CPU ─────────────────────────────────────────
  function cpuTurn() {
    const h = G.hands[1];
    if (G.phase === 'draw') {
      const top = G.discard[G.discard.length - 1], now = best(h).dw;
      const withTop = bestDiscard(h.concat(top));
      const take = top && withTop.c !== top && withTop.dw < now - (level === 0 ? 4 : 1) && (level > 0 || Math.random() < 0.6);
      drawFrom(1, take ? 'disc' : 'stock'); G.cpuT = 0.9; return;
    }
    const bd = bestDiscard(h);
    let c = bd.c;
    if (level === 0 && Math.random() < 0.3) c = h[Math.floor(Math.random() * h.length)];
    const after = best(h.filter(x => x !== c)).dw;
    const knockAt = level === 2 ? (after === 0 ? 0 : after <= 4 ? after : -1) : level === 1 ? 10 : 6;
    const knock = after === 0 || (after <= 10 && after <= knockAt);
    discard(1, c, knock);
  }
  function update(dt) {
    if (!G) return;
    G.msgT -= dt; if (G.anim) { G.anim.t += dt * 4; if (G.anim.t >= 1) G.anim = null; }
    if (frozen || G.over) return;
    if (G.phase !== 'end' && (G.turn === 1 || auto)) { G.cpuT -= dt; if (G.cpuT <= 0) { const sw = G.turn; if (auto && sw === 0) { G.hands = [G.hands[1], G.hands[0]]; cpuTurn(); G.hands = [G.hands[1], G.hands[0]]; } else cpuTurn(); G.cpuT = Math.max(G.cpuT, 0.8); } }
  }

  // ── DISEGNO ─────────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H;
    const port = H > W;
    const cw = port ? Math.min(W / 5, H / 8, 100) : Math.min(W / 8.5, H / 6.3, 110), ch = cw * 1.42;
    const cpuY = port ? 74 : 54;
    geo = { W, H, port, cw, ch, stock: { x: W / 2 - cw - 10, y: H / 2 - ch / 2 - 10 }, disc: { x: W / 2 + 10, y: H / 2 - ch / 2 - 10 }, handY: H - ch - 18, cpuY, cpuHand: { x: W / 2, y: cpuY } };
  }
  function handXs(n, cw, maxW, groups) {
    // spazio extra tra un gruppo e l'altro
    const gaps = groups ? groups.length : 0, step = Math.min(cw * 0.78, (maxW - cw - gaps * cw * 0.25) / Math.max(1, n - 1)), xs = [];
    let x = 0, gi = 0, cnt = 0;
    for (let i = 0; i < n; i++) { xs.push(x); cnt++; x += step; if (groups && gi < groups.length && cnt === groups[gi]) { x += cw * 0.25; gi++; cnt = 0; } }
    const tot = xs[n - 1] + cw; return xs.map(v => v + (geo.W - tot) / 2);
  }
  function drawHands(ctx) {
    const { cw, ch } = geo, end = G.phase === 'end' && G.end && !G.end.draw;
    // CPU: dorso, o carte scoperte a fine mano
    const ch1 = G.hands[1];
    if (end) {
      const b = best(ch1), cards = b.melds.flat().concat(b.dead), xs = handXs(cards.length, cw * 0.8, geo.W - 40, b.melds.map(m => m.length));
      cards.forEach((c, i) => { const isDead = b.dead.includes(c), laid = G.end.laid.includes(c); C.face(ctx, xs[i], geo.cpuY + (isDead && !laid ? 10 : 0), cw * 0.8, ch * 0.8, c, laid, isDead && !laid ? 0.25 : 0); });
    } else {
      const xs = handXs(ch1.length, cw * 0.7, Math.min(geo.W - 40, cw * 6));
      ch1.forEach((c, i) => C.back(ctx, xs[i], geo.cpuY, cw * 0.7, ch * 0.7, BACK));
    }
    // giocatore
    const h = G.hands[0], groups = G.meldCount || [], xs = handXs(h.length, cw, geo.W - 30, groups);
    const meldSet = new Set(h.slice(0, groups.reduce((s, n) => s + n, 0)));
    handRects = [];
    h.forEach((c, i) => {
      const sel = G.hover === c, lift = (G.drawn === c && G.phase === 'discard' ? 14 : 0) + (sel ? 8 : 0);
      const y = geo.handY - lift;
      C.face(ctx, xs[i], y, cw, ch, c, G.knockMode && G.phase === 'discard', 0);
      if (!meldSet.has(c)) { ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.roundRect(xs[i], y + ch - 8, i < h.length - 1 ? xs[i + 1] - xs[i] : cw, 8, 3); ctx.fill(); }
      handRects.push({ c, x: xs[i], y, w: i < h.length - 1 ? xs[i + 1] - xs[i] : cw, h: ch });
    });
    // sottolineature dorate sotto le combinazioni
    let k = 0; groups.forEach(n => { const x0 = xs[k], x1 = xs[k + n - 1] + cw; ctx.fillStyle = '#e8b64a'; ctx.fillRect(x0 + 4, geo.handY + ch + 5, x1 - x0 - 8, 3); k += n; });
  }
  function draw(ctx, W, H) {
    if (!G) prep();
    layout();
    A.table(ctx, W, H, FELT, { material: 'felt' });
    const { cw, ch } = geo;
    // mazzo e scarti
    for (let k = Math.min(4, Math.ceil(G.stock.length / 8)) - 1; k >= 0; k--) C.back(ctx, geo.stock.x - k * 1.5, geo.stock.y - k * 1.5, cw, ch, BACK);
    PP.text(`${G.stock.length}`, geo.stock.x + cw / 2, geo.stock.y + ch + 14, 11, 'rgba(255,255,255,.6)', 'center', 800);
    C.slot(ctx, geo.disc.x, geo.disc.y, cw, ch, '');
    if (G.discard.length > 1) C.face(ctx, geo.disc.x - 3, geo.disc.y + 2, cw, ch, G.discard[G.discard.length - 2]);
    if (G.discard.length) C.face(ctx, geo.disc.x, geo.disc.y, cw, ch, G.discard[G.discard.length - 1]);
    const myDraw = G.phase === 'draw' && G.turn === 0 && !auto;
    if (myDraw && Math.sin(PP.time * 5) > 0) { ctx.strokeStyle = 'rgba(232,182,74,.8)'; ctx.lineWidth = 3; for (const p of [geo.stock, geo.disc]) { ctx.beginPath(); ctx.roundRect(p.x - 4, p.y - 4, cw + 8, ch + 8, 10); ctx.stroke(); } }
    drawHands(ctx);
    // tabellone
    if (geo.port) {
      A.panel(ctx, 12, 10, 200, 40, 12, '#0e2a1e', { depth: 3 });
      PP.text(`You ${G.score[0]}  ·  CPU ${G.score[1]}`, 24, 30, 14, '#ffe08a', 'left', 900); PP.text(`/${TARGETS[target]}`, 200, 30, 11, 'rgba(255,255,255,.55)', 'right', 700);
    } else {
      A.panel(ctx, 12, H / 2 - 50, 120, 100, 12, '#0e2a1e', { depth: 3 });
      PP.text('You', 26, H / 2 - 24, 13, '#fff', 'left', 800); PP.text(`${G.score[0]}`, 118, H / 2 - 24, 18, '#ffe08a', 'right', 900);
      PP.text('CPU', 26, H / 2 + 4, 13, '#fff', 'left', 800); PP.text(`${G.score[1]}`, 118, H / 2 + 4, 18, '#ffe08a', 'right', 900);
      PP.text(`to ${TARGETS[target]}`, 72, H / 2 + 32, 11, 'rgba(255,255,255,.55)', 'center', 700);
    }
    // informazioni e pulsanti
    BTN = [];
    const dw = best(G.hands[0].length === 11 ? G.hands[0].filter(c => c !== bestDiscard(G.hands[0]).c) : G.hands[0]).dw;
    const info = G.phase === 'end' ? '' : G.turn === 1 ? 'CPU is thinking…' : G.phase === 'draw' ? 'Draw from the stock or the discard pile' : G.knockMode ? 'Tap the card to discard face down and knock' : 'Tap a card to discard it';
    PP.text(info, W / 2, geo.handY - 28, 13, 'rgba(255,255,255,.85)', 'center', 750);
    const myDw = best(G.hands[0]).dw;
    PP.text(`Deadwood ${G.hands[0].length === 11 ? best(G.hands[0].filter(c => c !== bestDiscard(G.hands[0]).c)).dw : myDw}`, W - 16, geo.handY - (geo.port ? 50 : 28), 13, dw <= 10 ? '#9ef0a8' : '#fff', 'right', 850);
    if (G.phase === 'discard' && G.turn === 0 && !auto) {
      const can = bestDiscard(G.hands[0]).dw <= 10;
      const r = A.button(ctx, geo.port ? W / 2 - 65 : geo.disc.x + cw + 24, geo.port ? geo.disc.y + ch + 26 : geo.disc.y + ch / 2 - 22, 130, 44, bestDiscard(G.hands[0]).dw === 0 ? 'Gin!' : G.knockMode ? 'Cancel' : 'Knock', { primary: can, disabled: !can, color: '#e8b64a' }); BTN.push({ ...r, a: 'knock' });
    }
    if (G.phase === 'end') {
      const e = G.end, bx = W / 2, by = H / 2 - 10;
      A.panel(ctx, bx - 170, by - 62, 340, 124, 16, '#0e2a1e', { depth: 4 });
      if (e.draw) PP.text('Hand drawn: no score', bx, by - 26, 18, '#fff', 'center', 850);
      else { PP.text(`${e.kind}! ${e.winner === 0 ? 'You score' : 'CPU scores'} ${e.pts}`, bx, by - 30, 20, e.winner === 0 ? '#ffe08a' : '#ffb0a0', 'center', 900); PP.text(`Knocker ${e.k.dw} · Defender ${e.ddw}${e.laid.length ? ` (${e.laid.length} laid off)` : ''}`, bx, by - 6, 12, 'rgba(255,255,255,.75)', 'center', 700); }
      if (!auto && !frozen) { const r = A.button(ctx, bx - 70, by + 14, 140, 40, G.score[0] >= TARGETS[target] || G.score[1] >= TARGETS[target] ? 'Results' : 'Next hand', { primary: true, color: '#e8b64a' }); BTN.push({ ...r, a: 'next' }); }
    }
    if (G.anim) { const a = G.anim, e = PP.easeOut(a.t); if (a.from) { const to = a.toDisc ? geo.disc : a.to === 0 ? { x: W / 2 - cw / 2, y: geo.handY } : { x: W / 2, y: geo.cpuY }; const x = lerp(a.from.x, to.x, e), y = lerp(a.from.y, to.y, e); if (a.open) C.face(ctx, x, y, cw, ch, a.c); else C.back(ctx, x, y, cw, ch, BACK); } }
    if (G.msgT > 0 && G.phase !== 'end') { ctx.globalAlpha = clamp(G.msgT * 2, 0, 1); PP.text(G.msg, W / 2, geo.stock.y - 22, 18, G.msgCol, 'center', 900); ctx.globalAlpha = 1; }
  }

  // ── INPUT ───────────────────────────────────────
  const inside = (p, r, w, h) => p.x >= r.x && p.x <= r.x + w && p.y >= r.y && p.y <= r.y + h;
  function pointerDown(p) {
    if (!G || G.over || frozen || auto) return;
    for (const b of BTN) if (A.hit(p, b)) { if (b.a === 'next') return nextHand(); if (b.a === 'knock') { G.knockMode = !G.knockMode; sfx.click && sfx.click(); return; } }
    if (G.turn !== 0) return;
    if (G.phase === 'draw') {
      if (inside(p, geo.stock, geo.cw, geo.ch)) return drawFrom(0, 'stock');
      if (G.discard.length && inside(p, geo.disc, geo.cw, geo.ch)) return drawFrom(0, 'disc');
      return;
    }
    if (G.phase === 'discard') {
      for (let i = handRects.length - 1; i >= 0; i--) { const r = handRects[i]; if (inside(p, r, r.w, r.h)) {
        const c = r.c;
        if (G.drawnFrom === 'disc' && c === G.drawn && G.hands[0].length === 11) { say('You can’t discard the card you just picked up', '#ffd0a0'); return; }
        if (G.knockMode) { const dw = best(G.hands[0].filter(x => x !== c)).dw; if (dw > 10) { say(`Deadwood would be ${dw}: too much to knock`, '#ffd0a0'); return; } G.knockMode = false; return discard(0, c, true); }
        return discard(0, c, false);
      } }
    }
  }
  function pointerMove(p) { G && (G.hover = (handRects.slice().reverse().find(r => inside(p, r, r.w, r.h)) || {}).c); }
  function keyDown(code) {
    if (!G || auto) return;
    if (G.phase === 'draw' && G.turn === 0) { if (code === 'KeyS') drawFrom(0, 'stock'); if (code === 'KeyD') drawFrom(0, 'disc'); }
    if (code === 'KeyK' && G.phase === 'discard') G.knockMode = !G.knockMode;
    if ((code === 'Enter' || code === 'Space') && G.phase === 'end') nextHand();
  }

  function demo(n) {
    start(); frozen = true; layout();
    const mk = s => s.split(' ').map(t => ({ r: '0A23456789TJQK'.indexOf(t[0]), s: 'SHDC'.indexOf(t[1]) }));
    if (n === 1) { G.hands[0] = mk('5H 6H 7H 9S 9D 9C KC 2D 3S JH'); sortHand(); G.turn = 0; G.phase = 'draw'; G.discard = mk('4C 8H'); G.score = [34, 21]; }
    else if (n === 2) { G.hands[0] = mk('5H 6H 7H 8H 9S 9D 9C 2D 3S AH 4D'); sortHand(); G.turn = 0; G.phase = 'discard'; G.drawn = G.hands[0].find(c => c.r === 8); G.drawnFrom = 'stock'; G.knockMode = true; G.score = [62, 48]; }
    else { G.hands[0] = mk('5H 6H 7H 8H 9S 9D 9C 2D AH 3C'); G.hands[1] = mk('QS QD QH 4C 5C 6C KD 8S 2S JD'); sortHand(); doKnock(0); G.score = [88, 55]; G.msgT = 0; }
  }
  function icon(c, S) {
    A.table(c, S, S, FELT, { vignette: 0.6 });
    const w = S * 0.32, h = w * 1.42;
    [[9, 0], [9, 1], [9, 2]].forEach(([r, s], i) => C.face(c, S * 0.08 + i * S * 0.14, S * 0.1 + i * S * 0.04, w, h, { r, s }));
    [[5, 1], [6, 1], [7, 1]].forEach(([r, s], i) => C.face(c, S * 0.42 + i * S * 0.14, S * 0.4 + i * S * 0.04, w, h, { r, s }));
  }

  PP.run({
    id: GAME_ID,
    title: 'Gin Rummy',
    intro: 'Form sets and runs, keep your deadwood low and knock before the CPU does.\nGo Gin with no deadwood at all for a 25-point bonus.',
    stats: () => [{ label: 'Games won', value: store.get('wins', 0), hi: true }, { label: 'Games', value: store.get('played', 0) }],
    choices: () => [
      { label: 'Play to', style: 'cards', value: target, onChange: i => { target = i; PP.showMain(); }, options: [{ label: '50 points', desc: 'A short game' }, { label: '100 points', desc: 'The standard game' }, { label: '150 points', desc: 'A long match' }] },
      { label: 'CPU', options: LEVELS, value: level, onChange: i => { level = i; PP.showMain(); }, descs: ['Makes careless discards', 'Knocks as soon as it can', 'Waits for a strong knock or Gin'] },
    ],
    playLabel: 'Deal',
    pauseText: () => `You ${G.score[0]} · CPU ${G.score[1]}`,
    init() { target = store.get('target', 1); level = store.get('level', 1); },
    start() { auto = false; frozen = false; store.set('target', target); store.set('level', level); start(); },
    update, draw, pointerDown, pointerMove, keyDown, demo, icon,
  });
})();
