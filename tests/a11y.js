/* Showcall accessibility check (axe-core, WCAG 2 A/AA + best practice). Run from the repo folder:
     python3 -m http.server 8765 &
     npm i --no-save axe-core playwright     (or set NODE_PATH to where they are installed)
     node tests/a11y.js
   Scans the website, owner portal, BEO Studio and every app view (start, crew tabs, planner, manager, Live Mode)
   at 390 px and 1300 px. Fails (exit 1) on any serious or critical issue; moderate ones are listed only. */
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:8765/';
let pw, AXE;
try { pw = require('playwright'); AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); }
catch (e) { console.error('Install first: npm i --no-save axe-core playwright'); process.exit(2); }

const VIEWS = [
  ['website', 'index.html'], ['owner portal', 'owner.html'], ['BEO Studio', 'beo.html'],
  ['price book "remove unused" confirm', 'owner.html#quotes', async p => { await p.evaluate(() => { const o = JSON.parse(localStorage.getItem('showcall-owner') || '{}'); if (o.qbook) { o.qbook.upcharges = Object.assign(o.qbook.upcharges || {}, { 'Old sample A': 3 }); localStorage.setItem('showcall-owner', JSON.stringify(o)); } }); await p.reload(); await p.waitForTimeout(200); if (await p.locator('#qunusedall').count()) await p.click('#qunusedall'); }],
  ['quote builder + proposal', 'owner.html#quotes', async p => { await p.selectOption('#qmenufrom', 'tpl:wedding'); await p.click('#qprop'); }], ['app start', 'app.html'],
  ...['shift', 'team', 'chat', 'tasks', 'games', 'watch'].map(t => ['crew ' + t, 'app.html', async p => { await p.click('[data-lay=floor]'); await p.click(`[data-tab=${t}]`); }]),
  ['planner', 'app.html', async p => p.click('[data-lay=planner]')],
  ['manager', 'app.html', async p => p.click('[data-lay=manager]')],
  ['manager push server box', 'app.html', async p => { await p.click('[data-lay=manager]'); await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; }); }],
  ['manager push near-full warning + limits', 'app.html', async p => { await p.route('https://push.example.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ count: 45, max: 50, sendLimit: 30, subscribeLimit: 60, subscribeWindowMin: 10 }) })); await p.click('[data-lay=manager]'); await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; }); await p.fill('[data-wpsrv]', 'https://push.example.com'); await p.fill('[data-wpkey]', 'k'.repeat(32)); await p.click('[data-act=push-newtopic]'); await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; }); await p.click('[data-act=wp-count]'); await p.waitForTimeout(300); if (!(await p.locator('.wpwarn').count())) throw new Error('warning not shown'); }],
  ['manager push server set, phone count', 'app.html', async p => { await p.click('[data-lay=manager]'); await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; }); await p.fill('[data-wpsrv]', 'https://push.example.com'); await p.fill('[data-wpkey]', 'k'.repeat(32)); await p.click('[data-act=push-newtopic]'); await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; }); }],
  ['crew background alerts opt-in', 'app.html#alerts=' + encodeURIComponent('https://push.example.com') + '~showcall-sample123', async p => { await p.click('[data-tab=watch]'); }],
  ['live (crew)', 'app.html', async p => { await p.click('[data-lay=floor]'); await p.click('[data-tab=shift]'); await p.selectOption('#me', 'Dana'); await p.click('[data-act=live-on]'); }],
  ['live (manager)', 'app.html', async p => { await p.click('[data-lay=planner]'); await p.click('[data-act=live-on]'); }],
];

(async () => {
  const browser = await pw.chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  let bad = 0;
  for (const width of [390, 1300]) {
    const ctx = await browser.newContext({ viewport: { width, height: 860 } });
    const p = await ctx.newPage();
    for (const [name, url, go] of VIEWS) {
      await p.goto(BASE + url); await p.waitForTimeout(250);
      if (go) {
        await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('em-v2-crew-watch') || '{}'); s.started = true; s.live = false; localStorage.setItem('em-v2-crew-watch', JSON.stringify(s)); });
        await p.reload(); await p.waitForTimeout(250); await go(p);
      }
      await p.addScriptTag({ content: AXE });
      const v = await p.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'] })).violations
        .map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, at: x.nodes.slice(0, 3).map(n => n.target.join(' ')) })));
      const serious = v.filter(x => x.impact === 'serious' || x.impact === 'critical');
      bad += serious.length;
      console.log((serious.length ? 'FAIL ' : 'PASS ') + `${name} @${width}` + (v.length ? '  ' + v.map(x => `${x.impact}:${x.id}(${x.n}) ${x.at.join(', ')}`).join(' | ') : ''));
    }
    await ctx.close();
  }
  await browser.close();
  console.log(bad ? `\n${bad} serious/critical issue types` : '\nNo serious or critical accessibility issues');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
