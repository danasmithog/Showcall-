/* Showcall push server tests. Run from the repo folder:
     python3 -m http.server 8765 &      (serve the folder)
     node tests/push.js                 (needs Playwright, like smoke.js)
   Checks the encryption against the RFC 8291 test vector, VAPID signatures, the server's rules (send key,
   channel names, push-service allowlist, codes stripped, expired phones removed), and the app end to end:
   manager sets the server and send key, a crew phone opts in from the join link, a test push arrives
   encrypted at a fake push service on this machine and decrypts to the right text, and the phone opts out.
   Nothing leaves this machine. Exit code 1 on any failure. */
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const BASE = process.env.BASE || 'http://localhost:8765/';
const SRV_PORT = 8797, FAKE_PORT = 8798;
let srv = null, fake = null;

const results = [];
const ok = (name, cond, extra) => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? '  ' + extra : '')); };
const b64u = b => Buffer.from(b).toString('base64url');
const unb64u = s => Buffer.from(s, 'base64url');

// Independent decryptor (Node's crypto module, not Web Crypto) acting as the phone.
function decrypt(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const uaPublic = uaEcdh.getPublicKey();
  const ecdh = uaEcdh.computeSecret(asPublic);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdh, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  if (plain[plain.length - 1] !== 2) throw new Error('bad padding delimiter');
  return plain.subarray(0, plain.length - 1).toString();
}
function verifyVapid(header, expectedAud) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header || '');
  if (!m) return false;
  const [h, c, s] = m[1].split('.');
  const pub = unb64u(m[2]);
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: 'jwk' });
  const claims = JSON.parse(unb64u(c));
  return crypto.verify('sha256', Buffer.from(h + '.' + c), { key, dsaEncoding: 'ieee-p1363' }, unb64u(s)) && claims.aud === expectedAud && claims.exp > Date.now() / 1000;
}
function newPhone(id) {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ua, auth, sub: { endpoint: `http://localhost:${FAKE_PORT}/sub/${id}`, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } } };
}

(async () => {
  const wp = await import(path.join(__dirname, '..', 'push-server', 'webpush.mjs'));
  const sv = await import(path.join(__dirname, '..', 'push-server', 'server.mjs'));

  // 1. RFC 8291 Appendix A test vector
  const vec = await wp.encrypt('When I grow up, I want to be a watermelon',
    { endpoint: 'https://x', keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } },
    { asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  ok('encryption matches RFC 8291 test vector', wp.b64u(vec) === 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  const ph = newPhone('x');
  ok('random-key message decrypts with Node crypto', decrypt(Buffer.from(await wp.encrypt('Doors in 5', ph.sub)), ph.ua, ph.auth) === 'Doors in 5');
  const vapid = { ...(await wp.generateVapidKeys()), subject: 'mailto:test@example.com' };
  ok('VAPID signature verifies, audience is the push service origin', verifyVapid(await wp.vapidAuth('https://fcm.googleapis.com/fcm/send/abc', vapid), 'https://fcm.googleapis.com'));

  // 2. Server rules (in-process, fake fetch)
  const sent = [];
  const fakeFetch = async (url, init) => { sent.push({ url, init }); return new Response(null, { status: /gone/.test(url) ? 410 : 201 }); };
  const store = new sv.MemoryStore();
  const sendKey = 'k'.repeat(32);
  const h = sv.createHandler({ vapid, sendKey, allowOrigin: 'https://example.github.io', store, fetchImpl: fakeFetch });
  const post = (p, body, auth) => h(new Request('https://push.test' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.github.io', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }, body: JSON.stringify(body) }));
  const real = newPhone('a'); real.sub.endpoint = 'https://fcm.googleapis.com/fcm/send/aaa';
  const gone = newPhone('b'); gone.sub.endpoint = 'https://fcm.googleapis.com/fcm/send/gone-bbb';
  ok('rejects a short channel name', (await post('/subscribe', { channel: 'abc', subscription: real.sub })).status === 400);
  ok('rejects an endpoint that is not a push service', (await post('/subscribe', { channel: 'showcall-test01', subscription: { ...real.sub, endpoint: 'https://evil.example/x' } })).status === 400);
  ok('rejects plain http push endpoints', (await post('/subscribe', { channel: 'showcall-test01', subscription: { ...real.sub, endpoint: 'http://fcm.googleapis.com/x' } })).status === 400);
  ok('accepts a phone subscription', (await post('/subscribe', { channel: 'showcall-test01', subscription: real.sub })).status === 201);
  await post('/subscribe', { channel: 'showcall-test01', subscription: gone.sub });
  ok('send without the manager key is refused', (await post('/send', { channel: 'showcall-test01', title: 'x' })).status === 401);
  ok('send with a wrong key is refused', (await post('/send', { channel: 'showcall-test01', title: 'x' }, 'z'.repeat(32))).status === 401);
  ok('nothing was sent before the manager key', sent.length === 0);
  const r = await (await post('/send', { channel: 'showcall-test01', title: 'Doors', body: 'Use door code 4821 or call 313-555-0142.', sev: 'stop', id: 'cue-1' }, sendKey)).json();
  ok('manager send reaches subscribed phones', r.sent === 1 && sent.length === 2, JSON.stringify(r));
  ok('expired phone (410) is removed', r.removed === 1 && (await store.list('showcall-test01')).length === 1);
  const toReal = sent.find(s => /aaa$/.test(s.url));
  const msg = JSON.parse(decrypt(Buffer.from(toReal.init.body), real.ua, real.auth));
  ok('codes and phone numbers stripped on the server', /door \[in vault\]/.test(msg.body) && !/4821|555/.test(msg.body), msg.body);
  ok('stop cues go out high urgency with a topic', toReal.init.headers.Urgency === 'high' && toReal.init.headers.Topic === 'cue-1' && toReal.init.headers['Content-Encoding'] === 'aes128gcm');
  ok('CORS answers only the allowed origin', (await h(new Request('https://push.test/subscribe', { method: 'OPTIONS', headers: { Origin: 'https://other.example' } }))).headers.get('Access-Control-Allow-Origin') === 'https://example.github.io');
  ok('unsubscribe removes the phone', (await (await post('/unsubscribe', { channel: 'showcall-test01', endpoint: real.sub.endpoint })).json()).removed === true && (await store.list('showcall-test01')).length === 0);

  // Rotation: a phone re-registers with its old address, the old one is dropped
  await post('/subscribe', { channel: 'showcall-test02', subscription: real.sub });
  await post('/subscribe', { channel: 'showcall-test03', subscription: real.sub });
  const rot = { ...real.sub, endpoint: 'https://fcm.googleapis.com/fcm/send/aaa-rotated' };
  const rr = await (await post('/subscribe', { channel: 'showcall-test02', subscription: rot, oldEndpoint: real.sub.endpoint })).json();
  const l2 = await store.list('showcall-test02');
  ok('rotated subscription replaces the old one', rr.replaced === true && rr.count === 1 && l2.length === 1 && l2[0].endpoint === rot.endpoint, JSON.stringify(rr));
  ok('rotation leaves other channels alone', (await store.list('showcall-test03')).length === 1);
  const same = await (await post('/subscribe', { channel: 'showcall-test02', subscription: rot, oldEndpoint: rot.endpoint })).json();
  ok('re-register with the same address keeps the phone', same.replaced === false && (await store.list('showcall-test02')).length === 1);

  // Per-channel send limit
  let clock = 1e9;
  const h2 = sv.createHandler({ vapid, sendKey, store, fetchImpl: fakeFetch, sendLimit: 3, now: () => clock });
  const post2 = (body, auth) => h2(new Request('https://push.test/send', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }, body: JSON.stringify(body) }));
  for (let i = 0; i < 5; i++) await post2({ channel: 'showcall-test02', title: 'x' }, 'z'.repeat(32));
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await post2({ channel: 'showcall-test02', title: 'Cue ' + i }, sendKey)).status);
  ok('wrong-key sends do not use up the limit; 3 sends go', codes.slice(0, 3).every(c => c === 200), codes.join(','));
  clock += 20000;
  const lim = await post2({ channel: 'showcall-test02', title: 'Cue 4' }, sendKey);
  ok('4th send in a minute gets 429 with Retry-After', codes[3] === 429 && lim.status === 429 && lim.headers.get('Retry-After') === '40', lim.headers.get('Retry-After'));
  ok('limit is per channel', (await post2({ channel: 'showcall-test03', title: 'x' }, sendKey)).status === 200);
  clock += 40001;
  ok('sends allowed again after the window', (await post2({ channel: 'showcall-test02', title: 'x' }, sendKey)).status === 200);
  ok('Retry-After is readable by the app (CORS)', /Retry-After/.test(lim.headers.get('Access-Control-Expose-Headers') || ''));

  // Per-channel new-phone limit on /subscribe, and the phone cap
  clock = 2e9;
  const st3 = new sv.MemoryStore();
  const h3 = sv.createHandler({ vapid, sendKey, store: st3, fetchImpl: fakeFetch, subscribeLimit: 3, maxPhones: 5, now: () => clock });
  const sub3 = (ch, id, oldEndpoint) => h3(new Request('https://push.test/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel: ch, subscription: { ...real.sub, endpoint: 'https://fcm.googleapis.com/fcm/send/' + id }, ...(oldEndpoint ? { oldEndpoint: 'https://fcm.googleapis.com/fcm/send/' + oldEndpoint } : {}) }) }));
  const jc = [];
  for (let i = 0; i < 4; i++) jc.push((await sub3('showcall-join01', 'p' + i)).status);
  ok('3 new phones go, 4th in the window gets 429', jc.join(',') === '201,201,201,429', jc.join(','));
  clock += 60000;
  const jl = await sub3('showcall-join01', 'p9');
  ok('new-phone 429 carries Retry-After (time left in 10 min)', jl.status === 429 && jl.headers.get('Retry-After') === '540', jl.headers.get('Retry-After'));
  ok('a phone already signed up can re-register past the limit', (await sub3('showcall-join01', 'p0')).status === 201);
  const rot3 = await sub3('showcall-join01', 'p1-new', 'p1');
  ok('a rotated phone renews past the limit and is not counted twice', rot3.status === 201 && (await rot3.json()).replaced === true && (await st3.list('showcall-join01')).length === 3);
  ok('a made-up old address does not skip the limit', (await sub3('showcall-join01', 'p8', 'never-there')).status === 429);
  ok('new-phone limit is per channel', (await sub3('showcall-join02', 'q0')).status === 201);
  ok('nothing stored for refused phones', (await st3.list('showcall-join01')).length === 3);
  clock += 540001;
  ok('new phones allowed again after the window', (await sub3('showcall-join01', 'p4')).status === 201 && (await sub3('showcall-join01', 'p5')).status === 201);
  const full = await sub3('showcall-join01', 'p6');
  ok('channel cap (MAX_PHONES) refuses a 6th phone', full.status === 429 && (await full.json()).error === 'channel is full' && (await st3.list('showcall-join01')).length === 5);
  ok('a phone on a full channel can still renew', (await sub3('showcall-join01', 'p5-new', 'p5')).status === 201 && (await st3.list('showcall-join01')).length === 5);

  // Read-only phone count for the manager
  const cnt = (ch, auth, method = 'GET') => h3(new Request('https://push.test/count?channel=' + ch, { method, headers: { Origin: 'https://danasmithog.github.io', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) } }));
  ok('count without the send key is refused', (await cnt('showcall-join01')).status === 401);
  ok('count with a wrong key is refused', (await cnt('showcall-join01', 'z'.repeat(32))).status === 401);
  const cj = await (await cnt('showcall-join01', sendKey)).json();
  ok('count with the send key gives phones, the cap and the limits only', cj.count === 5 && cj.max === 5 && cj.sendLimit === 30 && cj.subscribeLimit === 3 && cj.subscribeWindowMin === 10 && Object.keys(cj).length === 5, JSON.stringify(cj));
  const h4 = sv.createHandler({ vapid, sendKey, store: st3, fetchImpl: fakeFetch, sendLimit: 7, subscribeLimit: 4, subscribeWindowMs: 300000, maxPhones: 9 });
  const cj4 = await (await h4(new Request('https://push.test/count?channel=showcall-join01', { headers: { Authorization: 'Bearer ' + sendKey } }))).json();
  ok('count reports this server\'s own limits', cj4.sendLimit === 7 && cj4.subscribeLimit === 4 && cj4.subscribeWindowMin === 5 && cj4.max === 9, JSON.stringify(cj4));
  const sj4 = await (await h4(new Request('https://push.test/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sendKey }, body: JSON.stringify({ channel: 'showcall-join01', title: 'x' }) }))).json();
  ok('send answer carries the phone count and cap', sj4.phones === 5 && sj4.max === 9, JSON.stringify(sj4));
  ok('count rejects a bad channel name', (await cnt('ab', sendKey)).status === 400);
  ok('count of an unknown channel is 0', (await (await cnt('showcall-nobody1', sendKey)).json()).count === 0);
  const before = (await st3.list('showcall-join01')).length, sentBefore = sent.length; await cnt('showcall-join01', sendKey);
  ok('count changes nothing', (await st3.list('showcall-join01')).length === before && sent.length === sentBefore);
  ok('CORS lets the app send the key to /count', /Authorization/.test((await h3(new Request('https://push.test/count', { method: 'OPTIONS', headers: { Origin: 'https://danasmithog.github.io' } }))).headers.get('Access-Control-Allow-Headers')));

  // 3. End to end: real node.mjs process + fake push service + the app in Chromium
  const phone = newPhone('crew1');
  const got = [];
  fake = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
      try { got.push({ path: req.url, vapid: verifyVapid(req.headers.authorization, `http://localhost:${FAKE_PORT}`), text: decrypt(Buffer.concat(chunks), phone.ua, phone.auth), urgency: req.headers.urgency }); }
      catch (e) { got.push({ error: String(e) }); }
      res.writeHead(201); res.end();
    });
  }).listen(FAKE_PORT);
  const keys = { ...(await wp.generateVapidKeys()) };
  const SEND = 'manager-send-key-for-tests-only';
  const storeFile = path.join(require('os').tmpdir(), 'showcall-push-test-' + process.pid + '.json');
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'push-server', 'node.mjs')], {
    env: { ...process.env, PORT: String(SRV_PORT), VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', SEND_KEY: SEND, ALLOW_ORIGIN: new URL(BASE).origin, SEND_LIMIT: '2', SUBSCRIBE_LIMIT: '1', MAX_PHONES: '1', STORE_FILE: storeFile, TEST_PUSH_HOST: `localhost:${FAKE_PORT}` },
    stdio: 'inherit',
  });
  await new Promise(r => setTimeout(r, 600));
  const SRV = `http://localhost:${SRV_PORT}`;
  ok('node server starts and answers /health', (await (await fetch(SRV + '/health')).json()).ok === true);

  const pw = require('playwright');
  const browser = await pw.chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  for (const width of [390, 1300]) {
    const W = ` @${width}`;
    const errors = [];
    const ctx = await browser.newContext({ viewport: { width, height: 860 } });
    await ctx.grantPermissions(['notifications'], { origin: new URL(BASE).origin });
    await ctx.addInitScript(sub => { // stand-in for the browser's push service (headless has none)
      let cur = null;
      PushManager.prototype.getSubscription = async () => cur;
      PushManager.prototype.subscribe = async opts => { window.__appKeyLen = opts.applicationServerKey.length; const j = { ...sub, endpoint: localStorage.getItem('__ep') || sub.endpoint }; window.__subscribes = (window.__subscribes || 0) + 1; cur = { endpoint: j.endpoint, toJSON: () => j, unsubscribe: async () => { cur = null; return true; } }; return cur; };
    }, phone.sub);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|net::|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    await p.goto(BASE + 'app.html'); await p.waitForTimeout(300);
    await p.click('[data-start=crew]').catch(() => {});
    await p.click('[data-lay=manager]'); await p.selectOption('#me', 'Avery'); await p.waitForTimeout(100);
    ok('manager sees push server box, not set up' + W, await p.locator('.wpbox summary', { hasText: 'Not set up' }).count());
    await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; });
    await p.fill('[data-wpsrv]', SRV + '/'); await p.fill('[data-wpkey]', SEND);
    await p.fill('[data-pushsrv]', ''); // ntfy off for this test so nothing leaves the machine
    const st = await p.evaluate(() => JSON.parse(localStorage.getItem('em-v2-crew-watch')).push);
    ok('server address and key saved on this device' + W, st.wp.url === SRV && st.wp.key === SEND && st.server === '');
    await p.click('[data-act=push-toggle]'); await p.waitForTimeout(100);
    ok('push box shows Set' + W, await p.locator('.wpbox summary', { hasText: 'Set' }).count());
    const link = await p.evaluate(() => joinLink());
    ok('join link carries server and channel' + W, link.includes('#alerts=' + encodeURIComponent(SRV) + '~showcall-'));
    await p.evaluate(() => { window.__shared = ''; navigator.share = async d => { window.__shared = d.text; }; });
    await p.click('[data-act=push-share]'); await p.waitForTimeout(100);
    ok('share text offers the one-tap link' + W, await p.evaluate(() => /Turn on background alerts/.test(window.__shared) && /#alerts=/.test(window.__shared)));
    ok('manager no sideways scroll with push box' + W, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    // Crew phone opens the join link
    await p.goto(link); await p.waitForTimeout(400);
    await p.click('[data-lay=floor]').catch(() => {}); await p.selectOption('#me', 'Dana'); await p.click('[data-tab=watch]'); await p.waitForTimeout(150);
    ok('crew sees opt-in, nothing subscribed yet' + W, await p.locator('[data-act=wp-sub]').count() && JSON.parse(require('fs').existsSync(storeFile) ? require('fs').readFileSync(storeFile, 'utf8') : '{}')[link.split('~')[1]] === undefined);
    ok('link removed from the address bar' + W, !(await p.evaluate(() => location.hash)));
    await p.click('[data-act=wp-sub]'); await p.waitForTimeout(500);
    ok('crew opted in: status says on' + W, await p.locator('[data-act=wp-unsub]').count() && /Background alerts on/.test(await p.locator('p[role=status]').innerText()));
    ok('app passed the 65-byte server key to subscribe' + W, await p.evaluate(() => window.__appKeyLen === 65));
    const subs = (await (await fetch(SRV + '/health')).ok) && JSON.parse(require('fs').readFileSync(storeFile, 'utf8'));
    const ch = decodeURIComponent(link.split('~')[1]);
    ok('server stored one subscription for the channel' + W, subs[ch] && Object.keys(subs[ch]).length === 1);
    ok('crew alerts card no sideways scroll' + W, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const readRec = () => p.evaluate(() => new Promise(res => { const o = indexedDB.open('showcall-push', 1); o.onupgradeneeded = () => o.result.createObjectStore('kv'); o.onsuccess = () => { const g = o.result.transaction('kv').objectStore('kv').get('sub'); g.onsuccess = () => { o.result.close(); res(g.result || null); }; }; }));
    const rec = await readRec();
    ok('opt-in kept for the service worker (server, channel, endpoint only)' + W, rec && rec.url === SRV && rec.ch === ch && rec.endpoint === phone.sub.endpoint && Object.keys(rec).length === 3, JSON.stringify(rec));
    const endpoints = () => Object.keys(JSON.parse(require('fs').readFileSync(storeFile, 'utf8'))[ch] || {});

    // Browser rotates the subscription: the service worker re-registers by itself
    let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 5000 }).catch(() => null);
    if (sw) {
      const swEp = `http://localhost:${FAKE_PORT}/sub/crew1-sw`;
      const rr = await sw.evaluate(async s => { try { return await self.renewPush(null, { ...s, toJSON: () => s }); } catch (e) { return { ok: false, why: String(e) }; } }, { ...phone.sub, endpoint: swEp });
      await p.waitForTimeout(200);
      ok('service worker re-registers a rotated subscription' + W, rr.ok && endpoints().length === 1 && endpoints()[0] === swEp, JSON.stringify(rr) + ' ' + endpoints());
      ok('app learns the new address from the service worker' + W, await p.evaluate(e => JSON.parse(localStorage.getItem('em-v2-crew-watch')).wpSub.endpoint === e, swEp));
      ok('service worker record updated' + W, (await readRec()).endpoint === swEp);
    } else ok('service worker available for rotation test' + W, false);

    // Browser rotated while closed: the app re-registers when it opens
    const rotEp = `http://localhost:${FAKE_PORT}/sub/crew1-rot`;
    await p.evaluate(e => localStorage.setItem('__ep', e), rotEp);
    await p.reload(); await p.waitForTimeout(700);
    ok('app re-registers a rotated subscription on open' + W, endpoints().length === 1 && endpoints()[0] === rotEp, endpoints().join(','));
    ok('app state and record follow the new address' + W, await p.evaluate(e => JSON.parse(localStorage.getItem('em-v2-crew-watch')).wpSub.endpoint === e, rotEp) && (await readRec()).endpoint === rotEp);
    await p.reload(); await p.waitForTimeout(500);
    ok('no re-register when nothing changed' + W, endpoints().length === 1 && await p.evaluate(() => window.__subscribes === 1));
    await p.evaluate(() => localStorage.removeItem('__ep'));

    // Manager sends a test push
    got.length = 0;
    await p.click('[data-lay=manager]'); await p.selectOption('#me', 'Avery'); await p.waitForTimeout(100);
    await p.click('[data-act=push-test]'); await p.waitForTimeout(800);
    ok('test push arrives at the push service, signed' + W, got.length === 1 && got[0].vapid, JSON.stringify(got));
    ok('push goes to the renewed address' + W, got[0] && got[0].path === '/sub/crew1-rot', got[0] && got[0].path);
    const m = got[0] && got[0].text ? JSON.parse(got[0].text) : {};
    ok('test push decrypts to the test message' + W, m.title === 'Showcall test' && /push works/.test(m.body) && m.sev === 'go', JSON.stringify(m));
    ok('manager log shows sent to 1 phone' + W, await p.locator('text=Sent to 1 phone').count());
    ok('full-channel warning shows from the send answer, no extra request' + W, await p.locator('.wpwarn.alert', { hasText: 'Push channel full: 1 of 1 phones' }).count());

    // Manager checks how many phones are signed up (read-only)
    await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; });
    ok('phone count filled in from the send answer' + W, await p.locator('small[role=status]', { hasText: '1 phone on this channel (limit 1)' }).count());
    ok('limits shown as defaults before a check' + W, await p.locator('.wplim', { hasText: 'Up to 30 sends a minute · 60 new phones per 10 min · 500 phones per channel (defaults' }).count());
    got.length = 0;
    await p.click('[data-act=wp-count]'); await p.waitForTimeout(400);
    ok('manager sees "1 phone on this channel"' + W, await p.locator('text=/1 phone on this channel/').count());
    ok('limits read from this server after Check' + W, await p.locator('.wplim', { hasText: 'Up to 2 sends a minute · 1 new phone per 10 min · 1 phone per channel' }).count() && !(await p.locator('.wplim', { hasText: 'defaults' }).count()));
    ok('full warning after Check' + W, await p.locator('.wpwarn.alert', { hasText: '1 of 1 phones' }).count());
    // Near-full and below: a stand-in /count answer (only in this test) with a bigger cap
    const fakeCount = n => p.route(SRV + '/count*', r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ count: n, max: 50, sendLimit: 30, subscribeLimit: 60, subscribeWindowMin: 10 }) }));
    const recount = async n => { await p.unroute(SRV + '/count*'); await fakeCount(n); await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; }); await p.click('[data-act=wp-count]'); await p.waitForTimeout(250); };
    await recount(40);
    ok('near-full warning at 80%' + W, await p.locator('.wpwarn:not(.alert)', { hasText: 'Push channel nearly full: 40 of 50 phones' }).count());
    await recount(39);
    ok('no warning below 80%' + W, !(await p.locator('.wpwarn').count()));
    await recount(50);
    await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; });
    ok('full warning at the cap; push card has no sideways scroll' + W, await p.locator('.wpwarn.alert').count() && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await p.unroute(SRV + '/count*');
    await p.screenshot({ path: require('os').tmpdir() + '/showcall-pushwarn-' + width + '.png', fullPage: false }).catch(() => {});
    ok('checking the count sends nothing' + W, got.length === 0);
    ok('manager push box no sideways scroll with count' + W, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    // Wrong key is reported, nothing sent
    got.length = 0;
    await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; });
    await p.fill('[data-wpkey]', 'wrong-key-wrong-key-wrong'); await p.click('[data-act=push-test]'); await p.waitForTimeout(500);
    ok('wrong send key is reported, nothing sent' + W, got.length === 0 && await p.locator('text=send key not accepted').count());
    await p.click('[data-act=wp-count]'); await p.waitForTimeout(300);
    ok('count with a wrong key says the key was not accepted' + W, await p.locator('small[role=status]', { hasText: 'Send key not accepted.' }).count());
    await p.fill('[data-wpkey]', SEND);

    // Send limit (SEND_LIMIT=2 on this server): second send goes, third is held back and explained
    got.length = 0;
    await p.click('[data-act=push-test]'); await p.waitForTimeout(500);
    await p.click('[data-act=push-test]'); await p.waitForTimeout(500);
    ok('send limit: one more goes, then held back' + W, got.length === 1, String(got.length));
    ok('manager sees "too many sends, try again in N s"' + W, await p.locator('text=/too many sends, try again in \\d+ s/').count());

    // Reset demo keeps push settings
    const resetBtn = p.locator('[data-act=reset]');
    if (await resetBtn.count()) { p.once('dialog', d => d.accept()); await resetBtn.first().click(); await p.waitForTimeout(200);
      ok('reset demo keeps push settings' + W, await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('em-v2-crew-watch')); return s.push && s.push.wp && s.push.wp.key.length > 16; })); }

    // Crew opts out
    await p.click('[data-lay=floor]'); await p.selectOption('#me', 'Dana'); await p.click('[data-tab=watch]'); await p.waitForTimeout(100);
    await p.click('[data-act=wp-unsub]'); await p.waitForTimeout(400);
    const after = JSON.parse(require('fs').readFileSync(storeFile, 'utf8'));
    ok('crew opt-out removes the subscription' + W, Object.keys(after[ch] || {}).length === 0 && await p.locator('[data-act=wp-sub]').count());
    ok('opt-out clears the service worker record' + W, (await readRec()) === null);

    // New-phone limit (SUBSCRIBE_LIMIT=1 on this server): rotations above went through; a fresh sign-up now waits
    await p.click('[data-act=wp-sub]'); await p.waitForTimeout(500);
    ok('crew past the new-phone limit sees "try again in N min"' + W, /Lots of phones are signing up for this event right now\. Try again in \d+ min\./.test(await p.locator('p[role=status]').innerText()) && await p.locator('[data-act=wp-sub]').count());
    ok('nothing stored for the held-back phone' + W, endpoints().length === 0);
    ok('no page errors' + W, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  await browser.close();
  srv.kill(); fake.close();
  try { require('fs').unlinkSync(storeFile); } catch (e) {}
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); if (srv) srv.kill(); if (fake) fake.close(); process.exit(1); });
