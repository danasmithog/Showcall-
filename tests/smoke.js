/* Showcall smoke tests. Run from the repo folder:
     python3 -m http.server 8765 &      (serve the folder)
     node tests/smoke.js                (needs Playwright: npm i -D playwright, or puppeteer-core with CHROME=/path)
   Checks: no page errors on all four pages, Live Mode, event codes, store.js, running late, crew locator,
   Ready carry-over after a delay and team counts, quotes (menu from BEO templates, per-item upcharges with rename carry-over and unused flags and good-better-best totals, logo note in client text, proposal settings with logo and terms, BEO notes word for word, proposal with signature lines), Live Mode announcements, payroll export, BEO Studio, Ready taps,
   chat, tasks, games, watch voice, owner portal sections, website request form, skip links and focus, no sideways scroll at 390 px and 1300 px,
   and Live Mode on a 1024 x 768 landscape tablet. Exit code 1 on any failure. */
const BASE = process.env.BASE || 'http://localhost:8765/';
let pw;
try { pw = require('playwright'); } catch (e) { console.error('Install Playwright first: npm i -D playwright'); process.exit(2); }

const results = [];
const ok = (name, cond, extra) => { results.push({ name, pass: !!cond, extra }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? '  ' + extra : '')); };

async function page(browser, width, errors) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|net::|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, p };
}
const noSideScroll = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const state = (p, k) => p.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), k);

(async () => {
  const browser = await pw.chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  for (const width of [390, 1300]) {
    const errors = [];
    const { ctx, p } = await page(browser, width, errors);
    const W = ` @${width}`;

    // Website
    await p.goto(BASE + 'index.html'); await p.waitForTimeout(300);
    ok('website loads' + W, await p.title());
    ok('website no sideways scroll' + W, await noSideScroll(p));
    await p.click('#reqform button[type=submit]');
    ok('request form: asks for missing details' + W, /name, company and a work email/.test(await p.locator('#done').innerText()));
    await p.fill('#reqform [name=name]', 'Sample Person'); await p.fill('#reqform [name=company]', 'Sample Co'); await p.fill('#reqform [name=email]', 'person@example.com');
    await p.click('#reqform button[type=submit]');
    ok('request form: nothing sent without an endpoint, shows copy text' + W, /hasn't been sent/.test(await p.locator('#done').innerText()) && /Sample Co/.test(await p.locator('#done').innerText()));

    // App: store.js present
    await p.goto(BASE + 'app.html'); await p.waitForTimeout(300);
    ok('store.js loaded' + W, await p.evaluate(() => !!window.ShowcallStore && ShowcallStore.status().adapter === 'local'));
    ok('start screen' + W, await p.locator('[data-start=crew]').count());
    await p.click('[data-start=crew]');
    ok('crew shift tab' + W, await p.locator('text=My shift').count());
    ok('app no sideways scroll (crew)' + W, await noSideScroll(p));

    // Live Mode
    await p.click('[data-act=live-on]');
    ok('live mode opens' + W, await p.locator('main.live').count());
    const cd1 = await p.locator('#lcd').textContent();
    ok('live countdown shows m:ss' + W, /^\d+:\d{2}(:\d{2})?$/.test(cd1.trim()), cd1);
    ok('live specials verbatim' + W, await p.locator('.live .verb', { hasText: 'free from all nuts, all seeds (sesame etc.) tomatoes, hummus, gluten, lactose and egg derived products' }).count());
    ok('crew cannot advance specials in live' + W, (await p.locator('.live [data-spec]').count()) === 0);
    ok('live no sideways scroll' + W, await noSideScroll(p));
    await p.click('[data-act=play]'); await p.waitForTimeout(1600);
    const cd2 = await p.locator('#lcd').textContent();
    ok('live countdown ticks' + W, cd1 !== cd2, cd1 + ' -> ' + cd2);
    await p.click('[data-act=play]');
    await p.click('[data-act=live-off]');
    ok('live mode exits' + W, (await p.locator('main.live').count()) === 0 && await p.locator('nav.tabs').count());
    // jump into the documentary pause (7:30 PM = 1170 min) with the app's own jump handler
    await p.evaluate(() => { const b = document.createElement('button'); b.dataset.jump = '1170'; document.body.appendChild(b); b.click(); b.remove(); });
    await p.click('[data-act=live-on]');
    ok('live shows pause red' + W, await p.locator('.lnow.stop', { hasText: 'SERVICE STOPS' }).count());
    ok('live: Now card is not a live region (no re-read each minute)' + W, (await p.locator('.lnow[aria-live]').count()) === 0);
    await p.waitForTimeout(150);
    ok('live: pause announced once in the status region' + W, /service stops/i.test(await p.locator('#announce').textContent()), await p.locator('#announce').textContent());
    const ann1 = await p.locator('#announce').textContent();
    await p.click('[data-act=play]'); await p.waitForTimeout(1300); await p.click('[data-act=play]');
    ok('live: ticking clock does not re-announce' + W, (await p.locator('#announce').textContent()) === ann1);
    await p.keyboard.press('Escape');
    ok('Escape leaves live' + W, (await p.locator('main.live').count()) === 0);

    // Event codes: crew bad code, manager creates, crew joins
    await p.fill('#jcode', 'abc'); await p.click('#jform button[type=submit]');
    ok('join rejects short code' + W, await p.locator('text=Codes are 6 letters').count());
    await p.click('[data-lay=manager]');
    await p.click('[data-act=code-new]');
    const code = (await p.locator('.codebig').textContent()).trim();
    ok('manager creates 6-letter code' + W, /^[A-HJKMNP-TV-Z]{6}$/.test(code), code);
    ok('manager no sideways scroll' + W, await noSideScroll(p));
    await p.click('[data-lay=floor]');
    await p.selectOption('#me', 'Dana');
    await p.fill('#jcode', code.toLowerCase()); await p.click('#jform button[type=submit]');
    ok('crew joins with code' + W, await p.locator('h2', { hasText: 'Joined event' }).count());
    await p.click('[data-act=code-leave]');
    await p.fill('#jcode', 'ZZZZZZ'); await p.click('#jform button[type=submit]');
    ok('unknown code explained' + W, await p.locator('text=No event with that code').count());

    // Running late (planner)
    await p.click('[data-lay=planner]');
    const lateBefore = (await state(p, 'em-v2-crew-watch')).late.length;
    await p.click('[data-latemin="10"]').catch(() => {});
    await p.click('[data-act=late-preview]');
    await p.click('[data-act=late-apply]');
    const s1 = await state(p, 'em-v2-crew-watch');
    ok('running late applies' + W, s1.late.length === lateBefore + 1);
    ok('planner live button' + W, await p.locator('[data-act=live-on]').count());
    await p.click('[data-act=live-on]');
    ok('manager can advance specials in live' + W, await p.locator('.live [data-spec]').count());
    await p.locator('.live [data-spec]').first().click();
    ok('special advances' + W, (await state(p, 'em-v2-crew-watch')).specials[0].status === 1);
    ok('late Got it in live' + W, await p.locator('.live [data-ack]').count());
    // Ready tap: managers see the count and who isn't ready
    ok('manager sees ready count in live' + W, await p.locator('.live .lrdy .ph .st', { hasText: /of \d+ ready/ }).count());
    await p.click('[data-act=simready]');
    ok('demo crew taps fill ready list' + W, /[1-9]\d* of \d+ ready/.test(await p.locator('.live .lrdy .ph .st').textContent()));
    await p.click('[data-act=live-off]');
    ok('focus returns to Open Live Mode' + W, await p.evaluate(() => document.activeElement && document.activeElement.dataset.act === 'live-on'));
    ok('planner no sideways scroll' + W, await noSideScroll(p));
    // Crew taps Ready for the next beat, and can undo
    await p.click('[data-lay=floor]'); await p.selectOption('#me', 'Dana');
    await p.click('[data-act=live-on]');
    const danaReady = async () => Object.values((await state(p, 'em-v2-crew-watch')).ready || {}).some(v => v.includes('Dana'));
    if (await danaReady()) await p.click('[data-act=ready]'); // the demo fill-in above may have marked Dana ready
    await p.click('[data-act=ready]');
    ok('crew Ready tap saves' + W, await danaReady());
    ok('Ready keeps keyboard focus' + W, await p.evaluate(() => document.activeElement && document.activeElement.dataset.act === 'ready'));
    ok('crew does not see others\' names' + W, (await p.locator('.live .lrdy .names').count()) === 0);
    await p.click('[data-act=ready]');
    ok('crew Ready undo' + W, !(await danaReady()));
    // Ready carries over when Running late moves the beat, flagged until reconfirmed; managers see team counts
    await p.click('[data-act=ready]');
    await p.click('[data-act=live-off]');
    await p.click('[data-lay=planner]');
    await p.click('[data-latemin="10"]').catch(() => {});
    await p.click('[data-act=late-preview]'); await p.click('[data-act=late-apply]');
    const rs = await state(p, 'em-v2-crew-watch');
    ok('Ready carries over after Running late' + W, Object.values(rs.ready || {}).some(v => v.includes('Dana')));
    ok('Ready tap flagged as before the delay' + W, Object.values(rs.readyStale || {}).some(v => v.includes('Dana')));
    await p.click('[data-act=live-on]');
    ok('manager sees ready by team' + W, (await p.locator('.live .lrdy .teams .st', { hasText: /^Team [AB]: \d+ of \d+$/ }).count()) === 2);
    ok('manager sees who tapped before the delay' + W, await p.locator('.live .lrdy .names', { hasText: 'Tapped before the delay' }).count());
    await p.click('[data-act=live-off]');
    ok('Now card shows team counts' + W, await p.evaluate(() => [...document.querySelectorAll('.now .muted')].some(e => /Team A \d+\/\d+ · Team B \d+\/\d+/.test(e.textContent))), await p.evaluate(() => [...document.querySelectorAll('.now .muted')].map(e => e.textContent).join(' | ')));
    await p.click('[data-lay=floor]'); await p.selectOption('#me', 'Dana'); await p.click('[data-act=live-on]');
    ok('crew asked to reconfirm after delay' + W, await p.locator('[data-act=ready]', { hasText: 'Still ready after the delay' }).count());
    await p.click('[data-act=ready]');
    const rs2 = await state(p, 'em-v2-crew-watch');
    ok('reconfirm keeps Ready and clears the flag' + W, await danaReady() && !Object.values(rs2.readyStale || {}).some(v => v.includes('Dana')));
    await p.click('[data-act=ready]');
    ok('Ready undo after reconfirm' + W, !(await danaReady()));
    if (width >= 960) ok('live two columns on wide landscape' + W, await p.evaluate(() => getComputedStyle(document.querySelector('main.live')).display === 'grid' && document.querySelector('.lspc').getBoundingClientRect().left > innerWidth / 2 - 40));
    else ok('live one column on phone' + W, await p.evaluate(() => getComputedStyle(document.querySelector('main.live')).display === 'flex'));
    await p.click('[data-act=live-off]');
    // Accessibility basics: skip link, one h1, main landmark, tab clicks keep focus
    ok('app skip link + main + h1' + W, await p.evaluate(() => !!document.querySelector('a.skip[href="#main"]') && !!document.querySelector('main#main') && document.querySelectorAll('h1').length === 1));
    await p.focus('[data-tab=chat]'); await p.keyboard.press('Enter');
    ok('tab change keeps focus on tab' + W, await p.evaluate(() => document.activeElement && document.activeElement.dataset.tab === 'chat'));
    await p.click('[data-tab=shift]');

    // Crew locator
    await p.click('[data-lay=floor]'); await p.selectOption('#me', 'Dana'); await p.click('[data-tab=team]');
    const ci = p.locator('[data-act=clockin]');
    if (await ci.count()) { await ci.first().click(); await p.click('[data-act=clockin-share]'); }
    const s2 = await state(p, 'em-v2-crew-watch');
    ok('crew locator: clock in + opt-in share' + W, s2.onClock.Dana === true && s2.sharing.Dana === true);
    ok('crew map renders' + W, await p.locator('svg.map, .map').count());

    // Crew chat: send a message, react to one
    await p.click('[data-tab=chat]');
    const msgsBefore = (await state(p, 'em-v2-crew-watch')).msgs.length;
    await p.fill('#draft', 'Smoke test: table 12 needs water');
    await p.click('#cform button[type=submit]');
    const sc = await state(p, 'em-v2-crew-watch');
    ok('chat sends a message' + W, sc.msgs.length === msgsBefore + 1 && sc.msgs.some(m => m.who === 'Dana' && m.text === 'Smoke test: table 12 needs water'));
    ok('chat message shows' + W, await p.locator('#msgs .msg.me', { hasText: 'table 12 needs water' }).count());
    const re = p.locator('[data-re]').first();
    if (await re.count()) { const k = await re.getAttribute('data-re'); await re.click(); ok('chat reaction' + W, await p.locator(`[data-re="${k}"][aria-pressed=true]`).count()); }
    ok('crew cannot see managers channel' + W, (await p.locator('[data-ch=mgr]').count()) === 0);
    ok('chat no sideways scroll' + W, await noSideScroll(p));

    // Tasks: crew can't create; crew can mark done; manager can create
    await p.click('[data-tab=tasks]');
    ok('crew has no new-task form' + W, (await p.locator('#tform').count()) === 0);
    const done = p.locator('[data-done]').first();
    if (await done.count()) { const id = +(await done.getAttribute('data-done')); await done.click(); ok('crew marks a task done' + W, (await state(p, 'em-v2-crew-watch')).tasks.find(x => x.id === id).done === true); }
    await p.fill('#iT', 'Smoke test idea: label the ice bins'); await p.click('#iform button[type=submit]');
    ok('idea from the floor saves' + W, (await state(p, 'em-v2-crew-watch')).ideas.some(i => i.text === 'Smoke test idea: label the ice bins'));
    await p.selectOption('#me', 'Avery');
    ok('manager sees new-task form' + W, await p.locator('#tform').count());
    await p.fill('#tT', 'Smoke test task'); await p.click('#tform button[type=submit]');
    ok('manager creates a task' + W, (await state(p, 'em-v2-crew-watch')).tasks.some(x => x.title === 'Smoke test task' && x.by === 'Avery'));
    await p.selectOption('#me', 'Dana');

    // Games: answer a trivia question, move on
    await p.click('[data-tab=games]');
    await p.locator('[data-ans]').first().click();
    ok('trivia answer recorded' + W, (await state(p, 'em-v2-crew-watch')).ans !== null);
    ok('trivia shows result' + W, await p.locator('text=/Correct\. 5 points\.|Not quite/').count());
    const qi0 = (await state(p, 'em-v2-crew-watch')).qi;
    await p.click('[data-act=nextq]');
    ok('trivia next question' + W, (await state(p, 'em-v2-crew-watch')).qi === qi0 + 1);

    // Watch voice: answers only from the record, never says codes
    await p.click('[data-tab=watch]');
    await p.click(`[data-say="What's next?"]`);
    const v1 = (await state(p, 'em-v2-crew-watch')).voice.filter(v => v.who === 'Dana').pop();
    ok('watch voice answers a phrase' + W, v1 && v1.q === "What's next?" && v1.a.length > 3);
    await p.click('[data-say="Parking code?"]');
    const v2 = (await state(p, 'em-v2-crew-watch')).voice.filter(v => v.who === 'Dana').pop();
    ok('watch voice never says codes' + W, v2 && /never spoken/.test(v2.a) && !/\d{3,}/.test(v2.a));
    await p.fill('#vq', 'What is the meaning of life?'); await p.click('#vform button[type=submit]');
    const v3 = (await state(p, 'em-v2-crew-watch')).voice.filter(v => v.who === 'Dana').pop();
    ok('watch voice does not guess' + W, v3 && /won't guess/.test(v3.a));
    ok('watch face shows' + W, await p.locator('.watch').count());
    ok('watch no sideways scroll' + W, await noSideScroll(p));

    // Owner portal opening page (KPI tags must wrap on a phone)
    await p.goto(BASE + 'owner.html'); await p.waitForTimeout(300);
    ok('owner opening page no sideways scroll' + W, await noSideScroll(p));
    await p.goto(BASE + 'owner.html#ai'); await p.waitForTimeout(300);
    ok('owner AI section (scoring table) no sideways scroll' + W, await noSideScroll(p));

    // Owner portal: quotes + payroll export
    await p.goto(BASE + 'owner.html#quotes'); await p.waitForTimeout(300);
    ok('owner store ok' + W, await p.evaluate(() => !!window.ShowcallStore));
    await p.fill('[data-q=name]', 'Test Gala'); await p.fill('[data-q=guests]', '150');
    await p.click('#qsave');
    ok('quote saves' + W, ((await state(p, 'showcall-owner')).quotes || []).length > 0);
    ok('owner no sideways scroll' + W, await noSideScroll(p));

    // Quote builder: menu items from BEO templates, proposal with signature lines, carried into BEO Studio
    ok('templates.js shared with owner portal' + W, await p.evaluate(() => !!window.ShowcallTemplates && !!ShowcallTemplates.gala));
    await p.selectOption('#qmenufrom', 'tpl:gala');
    const qm1 = ((await state(p, 'showcall-owner')).qd.menu || []);
    ok('quote menu: items added from gala template' + W, qm1.length === 6, String(qm1.length));
    ok('quote menu: names copied as written' + W, qm1.some(m => m.n === 'Moroccan chickpea cake, tomato & arugula salad') && qm1.find(m => m.n === 'Garden salad').t.join() === 'V,GF');
    await p.selectOption('#qmenufrom', 'tpl:gala');
    ok('quote menu: no duplicates on re-add' + W, ((await state(p, 'showcall-owner')).qd.menu || []).length === 6);
    await p.click('[data-qmidel="0"]');
    ok('quote menu: remove an item' + W, ((await state(p, 'showcall-owner')).qd.menu || []).length === 5);
    await p.click('#qmenuadd'); await p.keyboard.type('Late-night sliders');
    ok('quote menu: add a custom item (keeps focus)' + W, ((await state(p, 'showcall-owner')).qd.menu || []).some(m => m.n === 'Late-night sliders'));
    await p.click('#qprop');
    const prop = p.locator('#qpropdoc');
    ok('proposal preview renders' + W, await prop.count());
    ok('proposal lists the menu' + W, await prop.locator('li', { hasText: 'Thyme roasted chicken' }).count() && await prop.locator('li', { hasText: 'Late-night sliders' }).count());
    ok('proposal has client + company signature lines' + W, (await prop.locator('.qsig').count()) === 2 && (await prop.locator('.qsig .sl').count()) === 6);
    ok('proposal hides cost and margin' + W, !/margin|estimated cost|internal/i.test(await prop.innerText()));
    ok('proposal no sideways scroll' + W, await noSideScroll(p));
    await p.fill('#qco', 'Sample Catering Co');
    await p.click('#qprop');
    ok('proposal uses company name' + W, await p.locator('#qpropdoc .qco', { hasText: 'Sample Catering Co' }).count());
    // Per-item upcharges (price book, by item name), proposal settings (contact, logo, terms) and BEO notes word for word
    const NOTE = '1 vegetarian entree free from tomatoes and nuts';
    ok('quote menu keeps the BEO note word for word' + W, ((await state(p, 'showcall-owner')).qd.menu || []).some(m => /chickpea/.test(m.n) && m.note === NOTE));
    ok('quote menu shows the BEO note' + W, await p.locator('#qmenu .qnote', { hasText: NOTE }).count());
    const before = await p.locator('#qout .qtot .r').innerText();
    await p.click('[data-qup="0"]'); await p.keyboard.type('6');
    const ob = await state(p, 'showcall-owner');
    ok('upcharge saved in the price book by item name' + W, ob.qbook.upcharges['Sirloin filet, herb butter, red wine demi'] === 6, JSON.stringify(ob.qbook.upcharges));
    ok('upcharge adds a priced line (servings from template share)' + W, await p.locator('#qout td', { hasText: 'Menu upgrade · Sirloin filet' }).count() && /68 servings × \$6\.00/.test(await p.locator('#qout').innerText()));
    ok('upcharge changes the total' + W, before !== await p.locator('#qout .qtot .r').innerText());
    ok('upcharge input keeps focus while typing' + W, await p.evaluate(() => document.activeElement && document.activeElement.dataset.qup === '0'));
    ok('price book lists the upcharge' + W, await p.locator('#qbook [data-qupn]').count() === 1);
    // Renaming an item with an upcharge offers to carry it over (never automatic)
    const SIR = 'Sirloin filet, herb butter, red wine demi';
    await p.fill('[data-qmi="0|n"]', 'Sirloin filet X'); await p.keyboard.press('Tab'); await p.waitForTimeout(100);
    ok('rename offers to carry the upcharge over' + W, await p.locator('#qmenumsg', { hasText: 'Carry it over' }).count() && await p.locator('#qcarryyes').count());
    ok('rename does not move the upcharge on its own' + W, (await state(p, 'showcall-owner')).qbook.upcharges[SIR] === 6 && !(await state(p, 'showcall-owner')).qbook.upcharges['Sirloin filet X']);
    await p.click('#qcarryno');
    ok('"No thanks" leaves the upcharge on the old name' + W, (await state(p, 'showcall-owner')).qbook.upcharges[SIR] === 6 && !(await state(p, 'showcall-owner')).qbook.upcharges['Sirloin filet X'] && !(await p.locator('#qcarryyes').count()));
    await p.fill('[data-qmi="0|n"]', SIR); await p.keyboard.press('Tab'); await p.waitForTimeout(100);
    ok('renaming back to a priced name makes no offer' + W, !(await p.locator('#qcarryyes').count()));
    await p.click('[data-qmi="0|n"]'); await p.keyboard.press('End'); await p.keyboard.type(' (8 oz)'); await p.keyboard.press('Tab'); await p.waitForTimeout(100);
    ok('typing a rename also offers the carry-over' + W, await p.locator('#qcarryyes').count(), await p.locator('#qmenumsg').innerText());
    await p.click('#qcarryyes');
    const cu = (await state(p, 'showcall-owner')).qbook.upcharges;
    ok('carry-over moves the upcharge to the new name' + W, cu[SIR + ' (8 oz)'] === 6 && !(SIR in cu), JSON.stringify(cu));
    ok('carry-over keeps the priced line' + W, /Menu upgrade · Sirloin filet, herb butter, red wine demi \(8 oz\)/.test(await p.locator('#qout').innerText()));
    ok('carry-over focuses the new +$ box' + W, await p.evaluate(() => document.activeElement && document.activeElement.dataset.qup === '0'));
    ok('good-better-best shows upcharge totals' + W, (await p.locator('#qgbb .qgup', { hasText: 'menu upgrades' }).count()) === 3 && /incl\. \$408 menu upgrades/.test(await p.locator('#qgbb').innerText()), await p.locator('#qgbb').innerText());
    // Price book tidy-up: upcharges on names no quote or menu row uses are flagged, never removed automatically
    await p.evaluate(() => { const o = JSON.parse(localStorage.getItem('showcall-owner')); o.qbook.upcharges['Retired sample dish'] = 4; localStorage.setItem('showcall-owner', JSON.stringify(o)); });
    await p.reload(); await p.waitForTimeout(300);
    ok('price book flags an upcharge no quote uses' + W, await p.locator('#qbook .qupl', { hasText: 'Retired sample dish' }).locator('.qunusedtag').count() === 1 && /1 upcharge is not used by any quote/.test(await p.locator('#qbook .qunused').innerText()));
    ok('upcharge in use is not flagged' + W, await p.locator('#qbook .qupl', { hasText: SIR + ' (8 oz)' }).locator('.qunusedtag').count() === 0);
    ok('unused upcharge is kept until removed' + W, (await state(p, 'showcall-owner')).qbook.upcharges['Retired sample dish'] === 4);
    await p.click('[data-qupdel="Retired sample dish"]');
    ok('removing it clears the flag' + W, !('Retired sample dish' in (await state(p, 'showcall-owner')).qbook.upcharges) && !(await p.locator('#qbook .qunused').count()) && (await state(p, 'showcall-owner')).qbook.upcharges[SIR + ' (8 oz)'] === 6);
    // "Remove all unused" with a confirm step: nothing goes until Yes, Cancel keeps everything, in-use upcharges never go
    await p.evaluate(() => { const o = JSON.parse(localStorage.getItem('showcall-owner')); o.qbook.upcharges['Old sample A'] = 3; o.qbook.upcharges['Old sample B'] = 5; localStorage.setItem('showcall-owner', JSON.stringify(o)); });
    await p.reload(); await p.waitForTimeout(300);
    ok('"Remove all unused" button shows the count' + W, /Remove all 2 unused/.test(await p.locator('#qunusedall').innerText()));
    await p.click('#qunusedall');
    ok('"Remove all" asks first and lists the names' + W, await p.locator('#qunusedyes').count() && /Old sample A.*Old sample B/.test(await p.locator('#qbook .qunusedask').innerText()) && (await state(p, 'showcall-owner')).qbook.upcharges['Old sample A'] === 3);
    ok('confirm step focuses the Yes button' + W, await p.evaluate(() => document.activeElement && document.activeElement.id === 'qunusedyes'));
    await p.click('#qunusedno');
    const ku = (await state(p, 'showcall-owner')).qbook.upcharges;
    ok('Cancel removes nothing' + W, ku['Old sample A'] === 3 && ku['Old sample B'] === 5 && /Nothing removed/.test(await p.locator('#qbook').innerText()) && await p.evaluate(() => document.activeElement && document.activeElement.id === 'qunusedall'));
    await p.click('#qunusedall'); await p.click('#qunusedyes');
    const ru = (await state(p, 'showcall-owner')).qbook.upcharges;
    ok('Yes removes only the unused upcharges' + W, !('Old sample A' in ru) && !('Old sample B' in ru) && ru[SIR + ' (8 oz)'] === 6, JSON.stringify(ru));
    ok('removal is confirmed and the flag clears' + W, /Removed 2 unused upcharges/.test(await p.locator('#qbook .qunuseddone').innerText()) && !(await p.locator('#qunusedall').count()) && !(await p.locator('#qbook .qunused').count()));
    await p.click('[data-qb="minimum"]', { clickCount: 3 }); await p.keyboard.type('3000');
    ok('price book typing keeps focus' + W, (await state(p, 'showcall-owner')).qbook.minimum === 3000);
    await p.fill('[data-qb="minimum"]', '2500');
    await p.fill('#qcontact', 'events@example.com · example.com');
    await p.fill('#qterms', 'Sample extra term one.\nSample extra term two.');
    await p.check('#qshownotes');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAIAAAB/FOjAAAAAE0lEQVR4nGO4uSWeJMQwqoEWGgChjPYByJtDIAAAAABJRU5ErkJggg==', 'base64');
    await p.setInputFiles('#qlogo', { name: 'logo.png', mimeType: 'image/png', buffer: png }); await p.waitForTimeout(300);
    ok('logo saved from upload' + W, /^data:image\/(png|jpeg);base64,/.test((await state(p, 'showcall-owner')).qprop.logo || ''));
    await p.click('#qprop');
    ok('copied client text notes the logo is on the PDF' + W, await p.evaluate(() => /PDF proposal with our logo/.test((q => qClientText(q, qCalc(q)))(JSON.parse(localStorage.getItem('showcall-owner')).qd))));
    ok('proposal shows logo and contact line' + W, await p.locator('#qpropdoc img.qlogo').count() && await p.locator('#qpropdoc .qcontact', { hasText: 'events@example.com' }).count());
    ok('proposal shows extra terms' + W, await p.locator('#qpropdoc li', { hasText: 'Sample extra term two.' }).count());
    ok('proposal shows menu note word for word' + W, await p.locator('#qpropdoc small.qn', { hasText: NOTE }).count());
    ok('proposal shows upcharge line, still no cost' + W, /Menu upgrade/.test(await p.locator('#qpropdoc').innerText()) && !/margin|estimated cost|internal/i.test(await p.locator('#qpropdoc').innerText()));
    ok('proposal settings no sideways scroll' + W, await noSideScroll(p));
    await p.click('#qlogodel');
    ok('no logo note in client text without a logo' + W, await p.evaluate(() => !/our logo/.test((q => qClientText(q, qCalc(q)))(JSON.parse(localStorage.getItem('showcall-owner')).qd))));
    ok('logo can be removed' + W, !(await state(p, 'showcall-owner')).qprop.logo);
    await p.evaluate(() => { window.print = () => { window.__printed = document.querySelector('#qprintbox .qsigs') ? 1 : 0; }; });
    await p.click('#qprint'); await p.waitForTimeout(150);
    ok('print proposal builds signature page' + W, await p.evaluate(() => window.__printed === 1));
    await p.click('#qsave'); await p.click('#qaccept');
    ok('accepted quote keeps its menu for BEO' + W, ((await state(p, 'showcall-owner')).quoteToBeo.menu || []).length === 6);
    await p.goto(BASE + 'beo.html'); await p.waitForTimeout(300);
    const qno = (await state(p, 'showcall-owner')).quoteToBeo.no;
    await p.selectOption('#fromquote', String(qno)); await p.waitForTimeout(200);
    const bm = ((await state(p, 'showcall-beo')) || {}).menu || [];
    ok('BEO from quote uses the quote menu' + W, bm.length === 6 && bm.some(m => m[0] === 'Late-night sliders') && (bm.find(m => m[0] === 'Dessert station') || [])[2] === 150 && (bm.find(m => m[0] === 'Thyme roasted chicken') || [])[2] === 75, JSON.stringify(bm.map(m => [m[0], m[2]])));
    ok('BEO from quote: special-plate count kept small' + W, (bm.find(m => /chickpea/.test(m[0])) || [])[2] === 1);
    const bs = ((await state(p, 'showcall-beo')) || {});
    ok('BEO from quote: note becomes a dietary special word for word, tied to its plate' + W, (bs.specs || []).includes(NOTE) && (bm.find(m => /chickpea/.test(m[0])) || [])[4] === NOTE);
    ok('BEO Studio: remove buttons are named per row' + W, await p.evaluate(() => { const l = [...document.querySelectorAll('#menu button, #beats button, #specs button')].map(b => b.getAttribute('aria-label') || ''); return l.length > 0 && l.every(x => /\d/.test(x)) && new Set(l).size === l.length; }));
    await p.goto(BASE + 'owner.html#quotes'); await p.waitForTimeout(200);

    // Owner portal: every section opens
    for (const s of ['overview', 'profit', 'events', 'aisales', 'sales', 'people', 'payroll', 'finance', 'legal', 'security', 'integrations', 'approvals', 'governance']) {
      await p.goto(BASE + 'owner.html#' + s); await p.waitForTimeout(80);
      ok(`owner section ${s} shows` + W, await p.evaluate(s => { const el = document.getElementById('s-' + s); return !!el && el.offsetParent !== null && !!el.querySelector('h2') && document.querySelectorAll('h1').length === 1; }, s));
    }
    await p.goto(BASE + 'owner.html#payroll'); await p.waitForTimeout(300);
    await p.click('#payapprove');
    const dl = p.waitForEvent('download', { timeout: 3000 }).catch(() => null);
    await p.click('#payexport');
    const d = await dl;
    ok('payroll CSV export' + W, d && /\.csv$/.test(d.suggestedFilename()));

    // BEO Studio
    await p.goto(BASE + 'beo.html'); await p.waitForTimeout(300);
    ok('BEO Studio loads' + W, await p.locator('#paper').count());
    await p.click('[data-tpl=wedding]').catch(() => {});
    await p.waitForTimeout(200);
    ok('BEO template saves through store' + W, ((await state(p, 'showcall-beo')) || {}).name === 'Wedding reception');
    ok('BEO no sideways scroll' + W, await noSideScroll(p));

    for (const u of ['index.html', 'owner.html', 'beo.html']) {
      await p.goto(BASE + u); await p.waitForTimeout(200);
      ok(u + ' skip link + main' + W, await p.evaluate(() => !!document.querySelector('a.skip[href="#main"]') && !!document.querySelector('main#main')));
    }

    ok('no page errors' + W, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // Tablet on the pass: 1024 x 768 landscape Live Mode
  {
    const errors = [];
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(String(e)));
    await p.goto(BASE + 'app.html'); await p.waitForTimeout(300);
    await p.click('[data-start=planner]'); await p.click('[data-act=live-on]');
    ok('tablet landscape: two columns', await p.evaluate(() => { const a = document.querySelector('.lcol').getBoundingClientRect(), b = document.querySelector('.lspc').getBoundingClientRect(); return b.left >= a.right - 1 && Math.abs(a.top - b.top) < 4; }));
    ok('tablet landscape: countdown above the fold', await p.evaluate(() => document.querySelector('#lcd').getBoundingClientRect().bottom < innerHeight));
    ok('tablet landscape: no sideways scroll', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    ok('tablet landscape: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  await browser.close();
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
