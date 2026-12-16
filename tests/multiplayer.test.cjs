// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// gin-rummy online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => { delete window.RTCPeerConnection; try { localStorage.setItem('gin-rummy:target', '0'); localStorage.setItem('gin-rummy:muted', 'true'); } catch (e) {} });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  const pages = [host, guest];
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(3500);
  const info = async p => p.evaluate(() => ({
    result: document.getElementById('result').textContent,
    turn: document.getElementById('hud-turn').textContent,
    score: document.getElementById('hud-score').textContent,
    hint: document.getElementById('hint').textContent,
    cards: document.querySelectorAll('#hand .card').length,
    oppBacks: document.querySelectorAll('#opponents .backs canvas').length,
    oppReveal: document.querySelectorAll('#opponents .reveal canvas').length,
    knockVisible: !document.getElementById('btn-knock').classList.contains('hidden'),
    knockDisabled: document.getElementById('btn-knock').disabled,
    knockText: document.getElementById('btn-knock').textContent,
    overlay: !document.getElementById('overlay').classList.contains('hidden'),
    ovName: document.getElementById('ov-name').textContent,
    ovText: document.getElementById('ov-text').textContent.replace(/\n/g, ' | '),
    primary: document.getElementById('ov-primary').textContent,
  }));
  const show = async label => console.log(label, 'HOST', JSON.stringify(await info(host)), 'GUEST', JSON.stringify(await info(guest)));
  await show('join');
  // privacy: durante il gioco l'ospite vede solo dorsi, nessuna carta host scoperta
  const g0 = await info(guest);
  console.log('PRIVACY guest oppBacks', g0.oppBacks, 'oppReveal', g0.oppReveal, 'ownCards', g0.cards);

  let handsDone = 0;
  async function playMatch(label, maxHands) {
    let moves = 0, lastProgress = Date.now(), handsAtStart = handsDone;
    for (let step = 0; step < 6000; step++) {
      const h = await info(host), g = await info(guest);
      if (h.overlay && g.overlay && /Play again/.test(h.primary) && /Play again/.test(g.primary)) {
        await show(label + ' over');
        console.log(label, 'moves', moves, 'hostOv:', h.ovName, '| guestOv:', g.ovName, '| score:', h.score);
        return { ok: true, matchOver: true };
      }
      if (maxHands && handsDone - handsAtStart >= maxHands && !h.overlay && !g.overlay) {
        await show(label + ' hands-done');
        return { ok: true, matchOver: false };
      }
      let acted = false;
      // pannello fine mano: Next hand (host arbitra; se clicca l'ospite manda 'next')
      for (let i = 0; i < 2 && !acted; i++) {
        const inf = i === 0 ? h : g;
        if (inf.overlay && /Next hand/.test(inf.primary)) {
          await pages[i].click('#ov-primary'); handsDone++; acted = true;
          console.log(label, 'hand over -> next, handsDone', handsDone, '|', inf.ovName, '|', inf.ovText);
        }
      }
      for (let i = 0; i < 2 && !acted; i++) {
        const inf = i === 0 ? h : g;
        if (inf.overlay) continue;
        if (/Draw from the stock/.test(inf.hint)) {
          await pages[i].click('#stock'); moves++; acted = true;
        } else if (/Tap the card to discard face down/.test(inf.hint)) {
          const ok = await pages[i].evaluate(() => {
            const c = document.querySelector('#hand .card.knock-ok');
            if (c) { c.click(); return true; } return false;
          });
          if (ok) { moves++; acted = true; }
        } else if (/Tap a card to discard/.test(inf.hint)) {
          if (inf.knockVisible && !inf.knockDisabled) {
            await pages[i].click('#btn-knock'); acted = true;
          } else {
            const ok = await pages[i].evaluate(() => {
              const cards = Array.from(document.querySelectorAll('#hand .card'));
              let bestC = null, bestDw = -1;
              cards.forEach(c => {
                const m = /deadwood (\d+)/.exec(c.getAttribute('aria-label') || '');
                const dw = m ? +m[1] : -1;
                if (dw > bestDw) { bestDw = dw; bestC = c; }
              });
              (bestC || cards[0]).click(); return true;
            });
            if (ok) { moves++; acted = true; }
          }
        }
      }
      if (acted) { lastProgress = Date.now(); await sleep(300); continue; }
      if (Date.now() - lastProgress > 30000) { await show(label + ' STUCK'); return { ok: false }; }
      await sleep(300);
    }
    await show(label + ' end-loop');
    return { ok: false };
  }

  const r1 = await playMatch('match1', 0);
  console.log('match1', JSON.stringify(r1), 'handsDone', handsDone);
  let r2 = { ok: false };
  if (r1.ok && r1.matchOver) {
    await host.click('#ov-primary'); await sleep(800);
    await guest.click('#ov-primary'); await sleep(2500);
    await show('rematch');
    r2 = await playMatch('match2-rematch', 1); // almeno una mano completa in rivincita
    console.log('match2', JSON.stringify(r2), 'handsDone', handsDone);
  }
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length || !r1.ok || !r2.ok ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(1); });
