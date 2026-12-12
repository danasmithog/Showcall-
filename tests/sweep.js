/* Showcall sideways-scroll sweep. Run from the repo folder:
     python3 -m http.server 8765 &      (serve the folder)
     node tests/sweep.js                (needs Playwright, like smoke.js)
   Opens every owner portal section, every crew tab (clocked out and clocked in, with a pause showing), the planner,
   manager and Live Mode views, BEO Studio and the website at 360, 390 and 1300 px wide, with every <details> box
   opened, and checks for sideways scroll and page errors. On a failure it names the widest element that sticks out,
   so the fix is quick. Exit code 1 on any failure. */
const BASE = process.env.BASE || 'http://localhost:8765/';
let pw;
try { pw = require('playwright'); } catch (e) { console.error('Install Playwright first: npm i -D playwright'); process.exit(2); }

const results = [];
const ok = (name, cond, extra) => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? '  ' + extra : '')); };

// Opens every <details>, then reports whether the page scrolls sideways and, if so, the element that sticks out most.
async function check(p, name) {
  const r = await p.evaluate(() => {
    document.querySelectorAll('details').forEach(d => { d.open = true; });
    const vw = innerWidth, over = document.documentElement.scrollWidth - vw;
    if (over <= 1) return { ok: true };
    let worst = null, most = 1;
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      // skip children of boxes that scroll on their own (they are allowed to be wide)
      let a = el.parentElement, inScroller = false;
      while (a && a !== document.body) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') { inScroller = true; break; } a = a.parentElement; }
      if (inScroller) continue;
      const out = b.right - vw;
      if (out > most) { most = out; worst = el; }
    }
    const tag = worst ? worst.tagName.toLowerCase() + (worst.id ? '#' + worst.id : '') + (worst.className && typeof worst.className === 'string' ? '.' + worst.className.trim().split(/\s+/).join('.') : '') + ' "' + (worst.textContent || '').trim().slice(0, 50) + '"' : '?';
    return { ok: false, over, tag };
  });
  ok(name, r.ok, r.ok ? '' : `${r.over}px too wide; widest: ${r.tag}`);
}

(async () => {
  const browser = await pw.chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  for (const width of [360, 390, 1300]) {
    const W = ` @${width}`;
    const errors = [];
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(String(e)));

    await p.goto(BASE + 'index.html'); await p.waitForTimeout(250);
    await check(p, 'website' + W);
    await p.goto(BASE + 'beo.html'); await p.waitForTimeout(250);
    await check(p, 'BEO Studio' + W);

    // Owner portal: every section
    await p.goto(BASE + 'owner.html'); await p.waitForTimeout(300);
    const sections = await p.evaluate(() => [...document.querySelectorAll('[id^="s-"]')].map(s => s.id.slice(2)));
    ok('owner portal lists its sections' + W, sections.length >= 15, String(sections.length));
    for (const s of sections) {
      await p.evaluate(h => { location.hash = h; }, s); await p.waitForTimeout(120);
      await check(p, 'owner › ' + s + W);
    }

    // App: start, crew tabs (clocked out, then clocked in with a pause showing), planner, manager, Live Mode
    await p.goto(BASE + 'app.html'); await p.waitForTimeout(300);
    await check(p, 'app start screen' + W);
    await p.click('[data-start=crew]').catch(() => {}); await p.waitForTimeout(150);
    const tabs = await p.evaluate(() => [...document.querySelectorAll('[data-tab]')].map(b => b.dataset.tab));
    ok('app lists its crew tabs' + W, tabs.length >= 6, tabs.join(','));
    for (const t of tabs) { await p.click(`[data-tab=${t}]`); await p.waitForTimeout(100); await check(p, 'crew › ' + t + W); }
    await p.click('[data-tab=shift]');
    const clockIn = p.locator('[data-act=clockin]').first();
    if (await clockIn.count()) { await clockIn.click(); await p.waitForTimeout(100); await check(p, 'crew › clock-in consent' + W); await p.click('[data-act=clockin-share]'); await p.waitForTimeout(100); }
    ok('clocked in with zone sharing on (opt-in tap)' + W, await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('em-v2-crew-watch')); return !!(s.onClock[s.me] && s.sharing[s.me]); }));
    const pauseBtn = p.locator('button', { hasText: /pause$/ }).first();
    if (await pauseBtn.count()) { await pauseBtn.click().catch(() => {}); await p.waitForTimeout(150); }
    for (const t of tabs) { await p.click(`[data-tab=${t}]`); await p.waitForTimeout(100); await check(p, 'crew › ' + t + ' (clocked in, pause)' + W); }
    for (const lay of ['planner', 'manager']) { await p.click(`[data-lay=${lay}]`); await p.waitForTimeout(150); await check(p, lay + ' view' + W); }
    const live = p.locator('[data-act=live-on]').first();
    if (await live.count()) { await live.click(); await p.waitForTimeout(200); await check(p, 'Live Mode' + W); await p.keyboard.press('Escape'); }
    ok('no page errors' + W, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  await browser.close();
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
