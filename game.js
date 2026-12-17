/* Gin Rummy by PewPlay — original PewPlay game, revised.
   Rules, card art (cards.js), targets (50/100/150) and the computer
   player (Easy/Normal/Sharp) are kept from the original: ten cards
   each, draw from the stock or the discard pile then discard, melds
   are sets of 3-4 of a rank and runs of 3+ in a suit (aces low),
   knock with deadwood 10 or less, Gin (no deadwood) scores the
   defender's deadwood + 25 with no laying off, an undercut scores
   the difference + 25, the defender lays off on the knocker's melds,
   a hand with two cards left in the stock is drawn, the dealer
   alternates and the non-dealer plays first, and the card just
   picked up from the discard pile cannot be discarded straight back.
   Zero-bar shell in the card-room colours (felt, walnut, cream, gold):
   mode top-left, big scoreboard top-centre, red fullscreen + pause/sound
   top-right also in the menu, mini ping bottom-left online only (a tiny
   ping/pong probe over the same room channel). vs Computer, 2 players on
   one device (pass-the-device, hands hidden) and Online (common
   lobby, host arbitrates). Gin Rummy is turn-based, so there is no
   pewplay-net.js / latency rule 4a and no lag-test: the host holds
   the stock and both hands, the guest sends only intentions (draw
   from here / discard this card, knocking or not) and the host
   broadcasts the table with the guest's own hand and the rival's
   card count only — the host's hand and the stock order are never
   sent to the guest until the hand ends and both hands are shown. */
(function () {
  'use strict';
  var C = window.Cards;
  var GAME_ID = 'gin-rummy';
  var SUITS = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
  var RANKS = ['', 'Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];
  var TARGETS = [50, 100, 150];
  var LEVELS = ['Easy', 'Normal', 'Sharp'];
  var MARKS = ['●', '■'];   // shape per player, besides colour
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function cardName(c) { return RANKS[c.r] + ' of ' + SUITS[c.s]; }
  function sameCard(a, b) { return a && b && a.r === b.r && a.s === b.s; }
  /* old save keys/formats kept: gin-rummy:target, :level, :played,
     :wins, :muted (JSON). */
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 2000;
    var g = ac.createGain(); g.gain.value = vol || 0.05;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sCard() { noise(0.08, 0.05, 2000); tone(520, 0.07, 'triangle', 0.07); }
  function sDraw() { noise(0.08, 0.04, 1600); tone(320, 0.05, 'triangle', 0.05); }
  function sKnock() { tone(180, 0.09, 'square', 0.09); setTimeout(function () { tone(180, 0.09, 'square', 0.09); }, 130); }
  function sBad() { tone(170, 0.08, 'square', 0.04); }
  function sWin() { [392, 523, 659, 784, 1046].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ---------- melds and deadwood (original solver) ---------- */
  function val(c) { return Math.min(10, c.r); }
  function ckey(c) { return c.s * 13 + c.r; }
  function allMelds(hand) {
    var out = [], r, s, i, j, k;
    for (r = 1; r <= 13; r++) {
      var same = hand.filter(function (c) { return c.r === r; });
      if (same.length >= 3) {
        out.push(same.slice());
        if (same.length === 4) for (k = 0; k < 4; k++)
          out.push(same.filter(function (_, x) { return x !== k; }));
      }
    }
    for (s = 0; s < 4; s++) {
      var cs = hand.filter(function (c) { return c.s === s; })
        .sort(function (a, b) { return a.r - b.r; });
      for (i = 0; i < cs.length; i++) {
        var run = [cs[i]];
        for (j = i + 1; j < cs.length && cs[j].r === run[run.length - 1].r + 1; j++) {
          run.push(cs[j]);
          if (run.length >= 3) out.push(run.slice());
        }
      }
    }
    return out;
  }
  var memo = new Map();
  function best(hand) {
    var sig = hand.map(ckey).sort(function (a, b) { return a - b; }).join(',');
    var m0 = memo.get(sig);
    if (m0) {
      var byKey = new Map(hand.map(function (c) { return [ckey(c), c]; }));
      return {
        dw: m0.dw,
        melds: m0.melds.map(function (m) { return m.map(function (k) { return byKey.get(k); }); }),
        dead: m0.dead.map(function (k) { return byKey.get(k); })
      };
    }
    var r = bestRaw(hand);
    if (memo.size > 5000) memo.clear();
    memo.set(sig, {
      dw: r.dw,
      melds: r.melds.map(function (m) { return m.map(ckey); }),
      dead: r.dead.map(ckey)
    });
    return r;
  }
  function bestRaw(hand) {
    var melds = allMelds(hand), bestDw = Infinity, bestSet = [];
    (function rec(i, used, chosen) {
      if (i === melds.length) {
        var dw = hand.filter(function (c) { return !used.has(c); })
          .reduce(function (sum, c) { return sum + val(c); }, 0);
        if (dw < bestDw) { bestDw = dw; bestSet = chosen.slice(); }
        return;
      }
      var m = melds[i];
      if (m.every(function (c) { return !used.has(c); })) {
        m.forEach(function (c) { used.add(c); });
        chosen.push(m); rec(i + 1, used, chosen); chosen.pop();
        m.forEach(function (c) { used.delete(c); });
      }
      rec(i + 1, used, chosen);
    })(0, new Set(), []);
    var inM = new Set();
    bestSet.forEach(function (m) { m.forEach(function (c) { inM.add(c); }); });
    return {
      dw: bestDw, melds: bestSet,
      dead: hand.filter(function (c) { return !inM.has(c); })
        .sort(function (a, b) { return (a.r - b.r) || (a.s - b.s); })
    };
  }
  function bestDiscard(hand) {
    var b = null;
    hand.forEach(function (c) {
      var r = best(hand.filter(function (x) { return x !== c; }));
      if (!b || r.dw < b.dw || (r.dw === b.dw && val(c) > val(b.c))) b = { c: c, dw: r.dw };
    });
    return b;
  }
  /* hand laid out as melds (gold) then deadwood, as the original */
  function layoutHand(hand) {
    var b = best(hand), cards = [], meldSizes = [];
    b.melds.forEach(function (m) {
      var sorted = m.slice().sort(function (x, y) { return (x.r - y.r) || (x.s - y.s); });
      meldSizes.push(sorted.length);
      sorted.forEach(function (c) { cards.push(c); });
    });
    b.dead.forEach(function (c) { cards.push(c); });
    return { cards: cards, meldSizes: meldSizes, dw: b.dw, dead: b.dead, melds: b.melds };
  }

  /* ---------- DOM ---------- */
  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage');
  var hudModeEl = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var scoreEl = $('scoreboard'), pingEl = $('ping'), pingMs = $('ping-ms');
  var sbNameL = $('sb-name-l'), sbNameR = $('sb-name-r');
  var sbScoreL = $('sb-score-l'), sbScoreR = $('sb-score-r');
  var sbSideL = $('sb-side-l'), sbSideR = $('sb-side-r');
  var btnPause = $('btn-pause'), btnFs = $('btn-fullscreen');
  var overlayEl = $('overlay'), passEl = $('pass');
  var resultEl = $('result'), hintEl = $('hint'), recordEl = $('record');
  var hudTurn = $('hud-turn'), hudScore = $('hud-score'), hudDead = $('hud-dead');
  var opponentsEl = $('opponents'), handEl = $('hand'), handLabel = $('hand-label');
  var stockEl = $('stock'), pileEl = $('pile'), deadBox = $('dead-box'), knockBtn = $('btn-knock');

  /* ---------- state ---------- */
  var mode = 'cpu';                 // cpu | duo | online
  var targetIdx = clamp(store('target') === null ? 1 : store('target'), 0, 2);
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var playing = false, paused = false, panelOpen = false, passOpen = false, counted = false;
  var viewer = 0, sessionDealer = 1, knockMode = false;
  var room = null, mySlot = 0;
  var stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var netRtt = null;   // mini ping readout, online only
  function syncChrome() {
    hudModeEl.classList.toggle('hidden', !playing);
    scoreEl.classList.toggle('hidden', !playing);
    btnPause.classList.toggle('hidden', !playing);
    var ping = playing && mode === 'online' && netRtt != null;
    pingEl.classList.toggle('hidden', !ping);
    if (ping) {
      var ms = Math.round(netRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function sendProbe(k, t) {
    if (!room) return;
    var m = { k: k, t: t };
    try {
      if (!room.sendDirect(m, { reliable: true })) {
        var pr = room.send(k, m);
        if (pr && pr.catch) pr.catch(function () {});
      }
    } catch (e) { /* ping is best-effort */ }
  }
  var timers = [];
  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }

  var S = null;   // authoritative state (cpu / duo / online host)
  var G = null;   // guest snapshot view (online guest)

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0, t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function names() {
    if (mode === 'cpu') return ['You', 'CPU'];
    if (mode === 'duo') return ['Player 1', 'Player 2'];
    return mySlot === 0 ? ['You', 'Rival'] : ['Rival', 'You'];
  }
  function isYou(p) { return mode !== 'duo' && p === (mode === 'cpu' ? 0 : mySlot); }
  function verb(p, third, second) { return isYou(p) ? second : third; }

  function resetMatch(firstDealer) {
    S = {
      hands: [[], []], stock: [], discard: [], turn: 0, phase: 'draw',
      scores: [0, 0], dealer: firstDealer, target: TARGETS[targetIdx],
      handsPlayed: 0, handWins: [0, 0], roundNo: 0,
      drawnFrom: null, drawnCard: null, end: null, last: null,
      matchOver: false, matchWinner: -1
    };
    dealHand();
  }
  function dealHand() {
    var deck = [];
    for (var s = 0; s < 4; s++) for (var r = 1; r <= 13; r++) deck.push({ r: r, s: s });
    shuffle(deck);
    S.hands = [deck.splice(0, 10), deck.splice(0, 10)];
    S.stock = deck;
    S.discard = [S.stock.pop()];
    S.turn = 1 - S.dealer;            // non-dealer plays first
    S.phase = 'draw';
    S.drawnFrom = null; S.drawnCard = null; S.end = null; S.last = null;
    knockMode = false;
  }

  /* view model for drawing/HUD, whatever the mode */
  function view() {
    if (mode === 'online' && mySlot === 1) {
      if (!G) return null;
      return {
        viewer: 1, hand: G.guestHand, counts: G.counts, stockN: G.stockN,
        top: G.top, discardN: G.discardN, turn: G.turn, phase: G.phase,
        scores: G.scores, dealer: G.dealer, target: G.target,
        handsPlayed: G.handsPlayed, roundNo: G.roundNo,
        drawnFrom: G.turn === 1 ? G.drawnFrom : null,
        drawnCard: G.turn === 1 ? G.drawnCard : null,
        end: G.end, last: G.last,
        matchOver: G.matchOver, matchWinner: G.matchWinner
      };
    }
    if (!S) return null;
    return {
      viewer: viewer, hand: S.hands[viewer],
      counts: S.hands.map(function (h) { return h.length; }),
      stockN: S.stock.length, top: S.discard[S.discard.length - 1],
      discardN: S.discard.length, turn: S.turn, phase: S.phase,
      scores: S.scores, dealer: S.dealer, target: S.target,
      handsPlayed: S.handsPlayed, roundNo: S.roundNo,
      drawnFrom: S.turn === viewer ? S.drawnFrom : null,
      drawnCard: S.turn === viewer ? S.drawnCard : null,
      end: S.end, last: S.last,
      matchOver: S.matchOver, matchWinner: S.matchWinner
    };
  }
  function myTurn() {
    var v = view();
    if (!playing || !v || v.phase === 'end' || panelOpen || passOpen || localLock) return false;
    if (mode === 'duo') return v.turn === viewer;
    if (mode === 'cpu') return v.turn === 0;
    return v.turn === mySlot;
  }
  /* deadwood the viewer would have after their best legal discard */
  function viewerDw(v) {
    if (!v.hand.length) return 0;
    if (v.hand.length !== 11) return best(v.hand).dw;
    var dw = Infinity;
    v.hand.forEach(function (c) {
      if (v.drawnFrom === 'disc' && sameCard(c, v.drawnCard)) return;
      dw = Math.min(dw, best(v.hand.filter(function (x) { return x !== c; })).dw);
    });
    return dw;
  }

  /* ---------- computer player (original logic) ---------- */
  function cpuDraw() {
    var h = S.hands[1];
    var top = S.discard[S.discard.length - 1], now = best(h).dw;
    var withTop = bestDiscard(h.concat(top));
    var take = top && withTop.c !== top && withTop.dw < now - (level === 0 ? 4 : 1) &&
      (level > 0 || Math.random() < 0.6);
    applyDraw(1, take ? 'disc' : 'stock');
  }
  function cpuDiscard() {
    var h = S.hands[1];
    var legal = h.filter(function (x) {
      return !(S.drawnFrom === 'disc' && sameCard(x, S.drawnCard));
    });
    var bd = null;
    legal.forEach(function (x) {
      var r = best(h.filter(function (y) { return y !== x; }));
      if (!bd || r.dw < bd.dw || (r.dw === bd.dw && val(x) > val(bd.c))) bd = { c: x, dw: r.dw };
    });
    var c = bd.c;
    if (level === 0 && Math.random() < 0.3) c = legal[(Math.random() * legal.length) | 0];
    var afterDw = best(h.filter(function (x) { return x !== c; })).dw;
    /* knock thresholds calibrated by simulation: waiting for a lower
       deadwood loses hands, so Sharp knocks as soon as it can */
    var knockAt = level === 2 ? 10 : level === 1 ? 7 : 6;
    var knock = afterDw === 0 || (afterDw <= 10 && afterDw <= knockAt);
    applyDiscard(1, c, knock);
  }
  function maybeCpu() {
    if (mode !== 'cpu' || !playing || !S || S.phase === 'end' || S.turn !== 1) return;
    after(reduced ? 0.35 : 0.85, function () {
      if (mode !== 'cpu' || !playing || !S || S.phase === 'end' || S.turn !== 1) return;
      if (S.phase === 'draw') {
        cpuDraw();
        after(reduced ? 0.35 : 0.8, function () {
          if (mode === 'cpu' && playing && S && S.phase === 'discard' && S.turn === 1) cpuDiscard();
        });
      } else cpuDiscard();
    });
  }

  /* ---------- authoritative actions ---------- */
  function applyDraw(p, src) {
    if (!S || S.phase !== 'draw' || S.turn !== p) return false;
    if (src === 'stock' && !S.stock.length) return false;
    if (src === 'disc' && !S.discard.length) return false;
    var c = src === 'stock' ? S.stock.pop() : S.discard.pop();
    S.hands[p].push(c);
    S.phase = 'discard'; S.drawnFrom = src; S.drawnCard = c;
    S.last = { kind: 'draw', p: p, src: src, card: src === 'disc' ? c : null };
    sDraw();
    afterAction(true);
    return true;
  }
  function applyDiscard(p, card, knock) {
    if (!S || S.phase !== 'discard' || S.turn !== p || !card) return false;
    var idx = S.hands[p].findIndex(function (c) { return sameCard(c, card); });
    if (idx < 0) return false;
    var c = S.hands[p][idx];
    if (S.drawnFrom === 'disc' && sameCard(c, S.drawnCard)) return false;
    if (knock && best(S.hands[p].filter(function (x) { return x !== c; })).dw > 10) return false;
    S.hands[p].splice(idx, 1);
    S.discard.push(c);
    S.drawnFrom = null; S.drawnCard = null;
    if (knock) { doKnock(p, c); return true; }
    sCard();
    S.last = { kind: 'discard', p: p, card: c };
    S.phase = 'draw'; S.turn = 1 - p;
    if (S.stock.length <= 2) {   // original: hand is a draw
      S.phase = 'end'; S.handsPlayed++;
      S.end = { draw: true, reveal: [S.hands[0].slice(), S.hands[1].slice()] };
      S.last = { kind: 'drawn-hand', p: p, card: c };
      if (mode === 'online') broadcast();
      render();
      after(reduced ? 0.4 : 1.05, handOverPanel);
      return true;
    }
    afterAction(false);
    return true;
  }
  function doKnock(p, discarded) {
    var opp = 1 - p, k = best(S.hands[p]), d = best(S.hands[opp]);
    var gin = k.dw === 0;
    var dead = d.dead.slice(), laid = [];
    if (!gin) {   // defender lays off on the knocker's melds (not after Gin)
      var melds = k.melds.map(function (m) { return m.slice(); });
      var changed = true;
      while (changed) {
        changed = false;
        for (var i = 0; i < dead.length; i++) {
          var c = dead[i], done = false;
          for (var j = 0; j < melds.length && !done; j++) {
            var m = melds[j];
            var isSet = m.every(function (x) { return x.r === m[0].r; });
            var ranks = m.map(function (x) { return x.r; });
            var fits = isSet ? c.r === m[0].r
              : c.s === m[0].s && (c.r === Math.min.apply(null, ranks) - 1 ||
                                   c.r === Math.max.apply(null, ranks) + 1);
            if (fits) {
              m.push(c); laid.push(c);
              dead = dead.filter(function (x) { return x !== c; });
              changed = true; done = true;
            }
          }
          if (done) break;
        }
      }
    }
    var ddw = dead.reduce(function (sum, c) { return sum + val(c); }, 0);
    var winner, pts, kind;
    if (gin) { winner = p; pts = ddw + 25; kind = 'Gin'; }
    else if (ddw <= k.dw) { winner = opp; pts = k.dw - ddw + 25; kind = 'Undercut'; }
    else { winner = p; pts = ddw - k.dw; kind = 'Knock'; }
    S.scores[winner] += pts;
    S.handWins[winner]++; S.handsPlayed++;
    S.phase = 'end';
    S.end = {
      draw: false, who: p, kind: kind, winner: winner, pts: pts,
      kdw: k.dw, ddw: ddw, laid: laid, discarded: discarded,
      reveal: [S.hands[0].slice(), S.hands[1].slice()]
    };
    S.last = { kind: 'knock', p: p, card: discarded, endKind: kind, winner: winner, pts: pts };
    S.matchOver = S.scores[winner] >= S.target;
    S.matchWinner = S.matchOver ? winner : -1;
    sKnock();
    if (mode === 'online') broadcast();
    render();
    after(reduced ? 0.4 : 1.15, handOverPanel);
  }
  function afterAction(stay) {
    knockMode = false;
    if (mode === 'online') broadcast();
    render();
    if (!S || S.phase === 'end') return;
    if (mode === 'cpu') maybeCpu();
    else if (mode === 'duo' && !stay && S.turn !== viewer) {
      var p = S.turn;
      after(reduced ? 0.15 : 0.6, function () {
        if (playing && mode === 'duo' && S && S.phase !== 'end' && S.turn === p && p !== viewer)
          passTo(p, lastText() + ' ' + names()[p] + ', your turn.');
      });
    }
  }
  function nextHand() {
    if (!S || S.phase !== 'end' || S.matchOver) return;
    S.dealer = 1 - S.dealer;
    S.roundNo++;
    dealHand();
    hidePanel();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = 'Hand ' + (S.roundNo + 1) + ' — ' + names()[S.dealer] +
      verb(S.dealer, ' deals', ' deal') + ', ' + names()[S.turn] +
      verb(S.turn, ' plays first.', ' play first.');
    if (mode === 'cpu') maybeCpu();
    else if (mode === 'duo') passTo(S.turn, resultEl.textContent);
  }

  /* ---------- text for the last action ---------- */
  function lastText() {
    var v = view(); if (!v || !v.last) return '';
    var n = names(), L = v.last;
    if (L.kind === 'draw') {
      return L.src === 'disc'
        ? n[L.p] + verb(L.p, ' takes the ', ' take the ') + cardName(L.card) + ' from the discard pile.'
        : n[L.p] + verb(L.p, ' draws from the stock.', ' draw from the stock.');
    }
    if (L.kind === 'discard')
      return n[L.p] + verb(L.p, ' discards the ', ' discard the ') + cardName(L.card) + '.';
    if (L.kind === 'drawn-hand')
      return n[L.p] + verb(L.p, ' discards the ', ' discard the ') + cardName(L.card) +
        '. No cards left: the hand is a draw.';
    if (L.kind === 'knock')
      return n[L.p] + verb(L.p, ' discards the ', ' discard the ') + cardName(L.card) +
        ' and ' + verb(L.p, 'knocks', 'knock') + (L.endKind === 'Gin' ? ' — Gin!' : '.') +
        ' ' + n[L.winner] + verb(L.winner, ' scores ', ' score ') + L.pts + '.';
    return '';
  }

  /* ---------- drawing the table (DOM cards, art from cards.js) ---------- */
  function cardCanvas(card, back) {
    var cv = document.createElement('canvas');
    cv.width = 200; cv.height = 280;
    var ctx = cv.getContext('2d');
    if (back) C.back(ctx, 4, 4, 192, 272, '#1d3f8a');
    else C.face(ctx, 4, 4, 192, 272, card);
    return cv;
  }
  function render() {
    var v = view(); if (!v) return;
    var n = names(), opp = 1 - v.viewer, ended = v.phase === 'end' && v.end;
    /* opponent seat: backs, or the revealed hand when the hand ends */
    opponentsEl.innerHTML = '';
    var seat = document.createElement('div');
    seat.className = 'seat' + (v.turn === opp && !ended ? ' on' : '');
    var who = MARKS[opp] + ' ' + n[opp] + ' · ' + v.counts[opp] +
      (v.counts[opp] === 1 ? ' card' : ' cards') +
      (v.dealer === opp ? ' · dealer' : '') + ' · ' + v.scores[opp] + ' pts';
    if (ended && v.end.reveal) {
      var lay = layoutHand(v.end.reveal[opp]);
      var laidKeys = {};
      (v.end.laid || []).forEach(function (c) { laidKeys[ckey(c)] = 1; });
      var meldN = lay.meldSizes.reduce(function (a, b) { return a + b; }, 0);
      seat.innerHTML = '<span class="who">' + who + '</span><span class="reveal"></span>';
      var rev = seat.querySelector('.reveal');
      lay.cards.forEach(function (c, i) {
        var cv = cardCanvas(c, false);
        if (i < meldN) cv.className = 'meld';
        if (opp !== (v.end.who === undefined ? -1 : v.end.who) && laidKeys[ckey(c)]) cv.className = 'laid';
        cv.setAttribute('role', 'img');
        cv.setAttribute('aria-label', cardName(c));
        rev.appendChild(cv);
      });
    } else {
      seat.innerHTML = '<span class="who">' + who + '</span><span class="backs"></span>';
      var backsEl = seat.querySelector('.backs');
      var shown = Math.min(v.counts[opp], 11);
      for (var k = 0; k < shown; k++) backsEl.appendChild(cardCanvas(null, true));
    }
    opponentsEl.appendChild(seat);
    /* centre: stock, discard pile, deadwood */
    stockEl.innerHTML = '';
    stockEl.appendChild(cardCanvas(null, true));
    var dn = document.createElement('span');
    dn.className = 'deck-n'; dn.textContent = v.stockN + ' in stock';
    stockEl.appendChild(dn);
    var turn = myTurn();
    var canDraw = turn && v.phase === 'draw';
    stockEl.classList.toggle('can-draw', !!canDraw);
    stockEl.setAttribute('aria-label', canDraw
      ? 'Draw from the stock (' + v.stockN + ' cards)'
      : 'Stock, ' + v.stockN + ' cards');
    pileEl.innerHTML = '';
    if (v.top) pileEl.appendChild(cardCanvas(v.top, false));
    pileEl.classList.toggle('can-draw', !!canDraw && !!v.top);
    pileEl.setAttribute('aria-label', v.top
      ? (canDraw ? 'Take the ' + cardName(v.top) + ' from the discard pile'
                 : 'Discard pile, top card ' + cardName(v.top))
      : 'Discard pile is empty');
    var dw = viewerDw(v);
    deadBox.className = dw <= 10 ? 'ok' : '';
    deadBox.innerHTML = '<span class="dw-n">' + dw + '</span>' +
      '<span class="dw-l">deadwood</span>' +
      '<span class="dw-l">' + (dw === 0 ? 'Gin!' : dw <= 10 ? 'you can knock' : 'knock at 10 or less') + '</span>';
    deadBox.setAttribute('aria-label', 'Your deadwood is ' + dw);
    /* hand, melds first with gold underlines */
    handEl.innerHTML = '';
    var handLay = passOpen ? null : layoutHand(ended && v.end.reveal ? v.end.reveal[v.viewer] : v.hand);
    var count = passOpen ? v.counts[v.viewer] : handLay.cards.length;
    var meldTotal = handLay ? handLay.meldSizes.reduce(function (a, b) { return a + b; }, 0) : 0;
    var groupStarts = {};
    if (handLay) {
      var acc = 0;
      handLay.meldSizes.forEach(function (sz) { if (acc > 0) groupStarts[acc] = 1; acc += sz; });
      if (acc > 0 && acc < count) groupStarts[acc] = 1;
    }
    for (var i = 0; i < count; i++) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'card'; btn.style.zIndex = i + 1;
      if (groupStarts[i]) btn.classList.add('group-start');
      if (passOpen) {
        btn.appendChild(cardCanvas(null, true));
        btn.disabled = true;
        btn.setAttribute('aria-label', 'Hidden card');
      } else {
        var c = handLay.cards[i];
        btn.appendChild(cardCanvas(c, false));
        btn.dataset.r = c.r; btn.dataset.s = c.s;
        btn.classList.add(i < meldTotal ? 'meld' : 'dead');
        var isDrawn = turn && v.phase === 'discard' && v.drawnCard && sameCard(c, v.drawnCard);
        if (isDrawn) btn.classList.add('drawn');
        var knockOk = false;
        if (turn && v.phase === 'discard' && knockMode) {
          knockOk = !(v.drawnFrom === 'disc' && sameCard(c, v.drawnCard)) &&
            best(v.hand.filter(function (x) { return !sameCard(x, c); })).dw <= 10;
          btn.classList.add(knockOk ? 'knock-ok' : 'dim');
        }
        btn.setAttribute('aria-label', cardName(c) +
          (i < meldTotal ? ', in a meld' : ', deadwood ' + val(c)) +
          (isDrawn ? ', just drawn' : '') +
          (turn && v.phase === 'discard' ? (knockMode
            ? (knockOk ? ', discard to knock' : ', cannot knock with this discard')
            : ', tap to discard') : ''));
        btn.addEventListener('click', (function (card) {
          return function (e) { e.currentTarget.blur(); humanDiscard(card); };
        })(c));
      }
      handEl.appendChild(btn);
    }
    requestAnimationFrame(function () {
      var w = handEl.clientWidth, cw = handEl.firstChild ? handEl.firstChild.offsetWidth : 80;
      if (count > 1 && w) {
        var step = Math.min(cw - 6, Math.max(14, (w - cw - 4) / (count - 1)));
        handEl.style.setProperty('--overlap', (step - cw) + 'px');
      } else handEl.style.setProperty('--overlap', '0px');
    });
    handLabel.textContent = passOpen ? '' :
      MARKS[v.viewer] + ' ' + n[v.viewer] + ' · ' + v.counts[v.viewer] + ' cards · ' +
      v.scores[v.viewer] + ' points' + (v.dealer === v.viewer ? ' · dealer' : '');
    /* HUD: mode top-left, big scoreboard top-centre, knock button, hint */
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer' : mode === 'duo' ? '2 players' : 'Online';
    hudModeSub.textContent = (mode === 'cpu' ? LEVELS[level] + ' · ' : '') +
      'first to ' + v.target;
    hudDead.textContent = 'Deadwood ' + dw + (dw <= 10 ? ' · knock ready' : '');
    sbNameL.textContent = MARKS[0] + ' ' + n[0];
    sbNameR.textContent = MARKS[1] + ' ' + n[1];
    sbScoreL.textContent = v.scores[0];
    sbScoreR.textContent = v.scores[1];
    sbSideL.classList.toggle('turn', !ended && v.turn === 0);
    sbSideR.classList.toggle('turn', !ended && v.turn === 1);
    hudTurn.textContent = ended ? (v.matchOver ? 'Game over' : 'Hand over')
      : MARKS[v.turn] + ' ' + n[v.turn] + (turn ? ' — your turn' : ' to play');
    hudScore.textContent = 'Hand ' + (v.roundNo + 1) + ' · first to ' + v.target;
    syncChrome();
    var canKnock = turn && v.phase === 'discard' && dw <= 10;
    knockBtn.classList.toggle('hidden', !(turn && v.phase === 'discard'));
    knockBtn.disabled = !canKnock && !knockMode;
    knockBtn.textContent = knockMode ? 'Cancel knock' : dw === 0 ? 'Gin!' : 'Knock';
    knockBtn.setAttribute('aria-label', knockMode ? 'Cancel knock'
      : canKnock ? (dw === 0 ? 'Go Gin with your next discard' : 'Knock with your next discard')
      : 'Knock is available at deadwood 10 or less; yours is ' + dw);
    hintEl.textContent = ended ? ''
      : passOpen ? 'Hands stay hidden until the next player is ready'
      : turn ? (v.phase === 'draw'
          ? 'Draw from the stock or take the ' + (v.top ? cardName(v.top) : 'discard')
          : knockMode ? 'Tap the card to discard face down and knock'
          : 'Tap a card to discard it' + (canKnock ? ' · or press ' + (dw === 0 ? 'Gin!' : 'Knock') : ''))
      : mode === 'cpu' ? 'CPU is thinking…'
      : mode === 'online' ? 'Waiting for your rival…'
      : 'Pass the device';
    if (v.last) resultEl.textContent = lastText();
  }

  /* ---------- human input ---------- */
  function humanDraw(src) {
    if (!myTurn()) return;
    var v = view();
    if (v.phase !== 'draw') {
      resultEl.textContent = 'You already drew — tap a card to discard it.';
      sBad(); return;
    }
    sendAction({ k: 'draw', src: src });
  }
  function humanDiscard(card) {
    if (!myTurn()) return;
    var v = view();
    if (v.phase !== 'discard') {
      resultEl.textContent = 'Draw first: tap the stock or the discard pile.';
      sBad(); return;
    }
    if (v.drawnFrom === 'disc' && sameCard(card, v.drawnCard)) {
      resultEl.textContent = 'You cannot discard the card you just picked up.';
      sBad(); return;
    }
    if (knockMode) {
      var dw = best(v.hand.filter(function (x) { return !sameCard(x, card); })).dw;
      if (dw > 10) {
        resultEl.textContent = 'Deadwood would be ' + dw + ': too much to knock. Pick another discard.';
        sBad(); return;
      }
      knockMode = false;
      sendAction({ k: 'discard', card: { r: card.r, s: card.s }, knock: true });
      return;
    }
    sendAction({ k: 'discard', card: { r: card.r, s: card.s }, knock: false });
  }
  function sendAction(m) {
    if (mode === 'online' && mySlot === 1) {
      localLock = true; render();
      if (!room.sendDirect(m, { reliable: true })) room.send(m.k, m);
      return;
    }
    var p = mode === 'duo' ? viewer : mySlot;
    if (m.k === 'draw') applyDraw(p, m.src);
    else if (m.k === 'discard') applyDiscard(p, m.card, m.knock);
  }
  stockEl.addEventListener('click', function (e) { e.currentTarget.blur(); humanDraw('stock'); });
  pileEl.addEventListener('click', function (e) { e.currentTarget.blur(); humanDraw('disc'); });
  knockBtn.addEventListener('click', function (e) {
    e.currentTarget.blur();
    if (!myTurn()) return;
    var v = view();
    if (v.phase !== 'discard') return;
    if (!knockMode && viewerDw(v) > 10) {
      resultEl.textContent = 'Deadwood ' + viewerDw(v) + ': you can knock at 10 or less.';
      sBad(); return;
    }
    knockMode = !knockMode; sClick(); render();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (e.key === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      if (panelOpen && paused) { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen && !passOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (!myTurn()) return;
    if (e.code === 'KeyS') { e.preventDefault(); humanDraw('stock'); return; }
    if (e.code === 'KeyD') { e.preventDefault(); humanDraw('disc'); return; }
    if (e.code === 'KeyK') { e.preventDefault(); knockBtn.click(); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      var cards = Array.prototype.slice.call(handEl.querySelectorAll('.card:not([disabled])'));
      if (!cards.length) return;
      var idx = cards.indexOf(document.activeElement);
      idx = idx < 0 ? 0 : clamp(idx + (e.key === 'ArrowRight' ? 1 : -1), 0, cards.length - 1);
      cards[idx].focus(); e.preventDefault();
    }
  });

  /* ---------- panels / hand over ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function handOverPanel() {
    var v = view();
    if (!v || v.phase !== 'end' || !v.end || panelOpen) return;
    var n = names(), e = v.end;
    var scoreLine = n[0] + ' ' + v.scores[0] + ' · ' + n[1] + ' ' + v.scores[1] +
      ' — first to ' + v.target + '.';
    if (!v.matchOver) {
      if (e.draw) {
        showPanel('Hand ' + (v.roundNo + 1) + ' over', 'Hand drawn',
          'The stock ran low, so nobody scores.\n' + scoreLine,
          'Next hand', nextHandIntent, 'Main menu', openMenu);
      } else {
        var w = e.winner;
        if (isYou(w)) sWin(); else if (mode !== 'duo') sLose();
        showPanel('Hand ' + (v.roundNo + 1) + ' over',
          e.kind + '! ' + n[w] + verb(w, ' scores ', ' score ') + e.pts,
          n[e.who] + verb(e.who, ' knocked with ', ' knocked with ') + e.kdw +
            ' deadwood; ' + n[1 - e.who] + ' had ' + e.ddw +
            (e.laid && e.laid.length ? ' after laying off ' + e.laid.length +
              (e.laid.length === 1 ? ' card' : ' cards') : '') + '.\n' + scoreLine,
          'Next hand', nextHandIntent, 'Main menu', openMenu);
      }
      return;
    }
    var mw = v.matchWinner;
    var youWon = mode === 'duo' ? null : isYou(mw);
    if (mode === 'cpu' && !counted) {
      counted = true;
      if (mw === 0) store('wins', (store('wins') || 0) + 1);
      updateRecord();
    }
    if (youWon) sWin(); else if (youWon === false) sLose();
    showPanel('Game over',
      mode === 'duo' ? n[mw] + ' wins!' : youWon ? 'You win the game!' : n[mw] + ' wins the game',
      'Final score ' + v.scores[0] + '–' + v.scores[1] + ' (first to ' + v.target + ').' +
        (mode === 'online' ? '\nPlay again if your rival agrees too — the first dealer swaps.' : ''),
      'Play again', function () {
        hidePanel();
        if (mode === 'online') requestRematch();
        else startLocal(mode, true);
      },
      'Main menu', openMenu);
  }
  function nextHandIntent() {
    hidePanel();
    if (mode === 'online' && mySlot === 1) {
      if (!room.sendDirect({ k: 'next' }, { reliable: true })) room.send('next', { k: 'next' });
      showPanel('Gin Rummy', 'Next hand…', 'Waiting for the next deal.',
        'Waiting…', function () {}, 'Leave game', openMenu);
    } else nextHand();
  }

  /* ---------- pass the device (duo) ---------- */
  var passPlayer = 0;
  function passTo(p, text) {
    passPlayer = p; passOpen = true; viewer = p; knockMode = false;
    $('pass-name').textContent = names()[p];
    $('pass-text').textContent = text;
    passEl.classList.remove('hidden');
    render();
    $('pass-ready').focus();
  }
  $('pass-ready').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    passOpen = false; viewer = passPlayer;
    passEl.classList.add('hidden');
    render();
  });
  $('pass-menu').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick(); openMenu();
  });

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, counts: S.hands.map(function (h) { return h.length; }),
      guestHand: S.hands[1], stockN: S.stock.length,
      top: S.discard[S.discard.length - 1] || null, discardN: S.discard.length,
      turn: S.turn, phase: S.phase, scores: S.scores, dealer: S.dealer,
      target: S.target, handsPlayed: S.handsPlayed, roundNo: S.roundNo,
      drawnFrom: S.turn === 1 ? S.drawnFrom : null,
      drawnCard: S.turn === 1 ? S.drawnCard : null,
      end: S.end, last: S.last,
      matchOver: S.matchOver, matchWinner: S.matchWinner
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (!room || !room.isHost || !S) return;
    if (m.k === 'draw') applyDraw(1, m.src);                 // validates turn/phase
    else if (m.k === 'discard') applyDiscard(1, m.card, !!m.knock);
    else if (m.k === 'next') { hidePanel(); nextHand(); }
    else if (m.k === 'again') { againPeer = true; checkRematch(); }
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }  // host is authoritative
    var wasEnd = G && G.phase === 'end', wasMatch = G && G.matchOver;
    appliedSeq = snap.seq; G = snap; localLock = false; knockMode = false;
    if (snap.last && snap.last.kind === 'discard') sCard();
    else if (snap.last && snap.last.kind === 'draw') sDraw();
    else if (snap.last && snap.last.kind === 'knock') sKnock();
    if (snap.phase !== 'end' && panelOpen) hidePanel();   // next hand / rematch started
    if (!snap.matchOver) { againMe = false; againPeer = false; }
    render();
    if (snap.phase === 'end' && (!wasEnd || (snap.matchOver && !wasMatch)))
      after(reduced ? 0.4 : 1.15, handOverPanel);
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = [];
    sessionDealer = 1 - sessionDealer;
    viewer = 0;
    resetMatch(sessionDealer);
    broadcast(); render();
    resultEl.textContent = 'New game — ' + names()[S.turn] +
      verb(S.turn, ' plays first.', ' play first.');
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1; viewer = mySlot;
    playing = true; paused = false; counted = false; passOpen = false; knockMode = false;
    localLock = false;
    againMe = false; againPeer = false; timers = [];
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false; netRtt = null;
    sessionDealer = 1;                    // host plays first in game one
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden'); passEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); syncChrome();
    hidePanel();
    if (r.isHost) {
      resetMatch(sessionDealer);
      broadcast(); render();
      resultEl.textContent = 'You play first. Draw from the stock or take the ' +
        cardName(S.discard[S.discard.length - 1]) + '.';
    } else {
      resultEl.textContent = 'Your rival plays first.';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, src: d.src, card: d.card, knock: d.knock };
      if (d.k === 'ping') { sendProbe('pong', d.t); return; }
      if (d.k === 'pong') {
        if (d.t) { var rtt = performance.now() - d.t; netRtt = netRtt == null ? rtt : netRtt + (rtt - netRtt) * 0.4; syncChrome(); }
        return;
      }
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    sendProbe('ping', performance.now());
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- screens ---------- */
  function startLocal(m, swapDealer) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    passOpen = false; knockMode = false;
    sessionDealer = swapDealer ? 1 - sessionDealer : 1;
    viewer = m === 'duo' ? 1 - sessionDealer : 0;
    store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden'); passEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); syncChrome();
    hidePanel();
    resetMatch(sessionDealer);
    render();
    resultEl.textContent = names()[S.turn] + verb(S.turn, ' plays first', ' play first') +
      '. Draw from the stock or take the ' + cardName(S.discard[S.discard.length - 1]) + '.';
    if (m === 'duo') passTo(S.turn, resultEl.textContent);
    else maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; passOpen = false; knockMode = false; timers = [];
    hidePanel(); passEl.classList.add('hidden');
    stageEl.classList.add('hidden'); syncChrome();
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function pauseGame() {
    if (!playing || panelOpen || passOpen) return;
    var v = view(); if (!v || v.phase === 'end') return;
    if (mode === 'online') {
      showPanel('Paused', 'Gin Rummy', 'Online games keep going — your rival can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Gin Rummy',
        'Hand ' + (v.roundNo + 1) + ' · ' + names()[0] + ' ' + v.scores[0] + ' · ' +
        names()[1] + ' ' + v.scores[1] + ' · first to ' + v.target +
        ' · Deadwood ' + viewerDw(v) + '.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function updateRecord() {
    var wins = store('wins') || 0, played = store('played') || 0;
    recordEl.textContent = played
      ? 'Games won vs Computer: ' + wins + ' · games started: ' + played : '';
  }

  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  segGroup('.seg-btn.lvl', 'level', level, function (v) { level = v; store('level', v); });
  segGroup('.seg-btn.tgt', 'target', targetIdx, function (v) { targetIdx = v; store('target', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Gin Rummy', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  /* fullscreen: red button inside the game, also in the menu.
     iPhone Safari has no element fullscreen: the button stays hidden.
     If the request is refused (iframe without allowfullscreen) it hides. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  syncSound(); updateRecord(); syncChrome();
  window.addEventListener('resize', function () { if (playing) render(); });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen && !passOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers + online heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} sendProbe('ping', performance.now()); }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && v.phase !== 'end') { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && v.phase !== 'end' && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  resetMatch(1);
  playing = false;
  requestAnimationFrame(frame);
})();
