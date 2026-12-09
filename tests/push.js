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

  // 3. End to end: real node.mjs process + fake push service + the app in Chromium
  const phone = newPhone('crew1');
  const got = [];
  fake = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
      try { got.push({ vapid: verifyVapid(req.headers.authorization, `http://localhost:${FAKE_PORT}`), text: decrypt(Buffer.concat(chunks), phone.ua, phone.auth), urgency: req.headers.urgency }); }
      catch (e) { got.push({ error: String(e) }); }
      res.writeHead(201); res.end();
    });
  }).listen(FAKE_PORT);
  const keys = { ...(await wp.generateVapidKeys()) };
  const SEND = 'manager-send-key-for-tests-only';
  const storeFile = path.join(require('os').tmpdir(), 'showcall-push-test-' + process.pid + '.json');
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'push-server', 'node.mjs')], {
    env: { ...process.env, PORT: String(SRV_PORT), VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', SEND_KEY: SEND, ALLOW_ORIGIN: new URL(BASE).origin, STORE_FILE: storeFile, TEST_PUSH_HOST: `localhost:${FAKE_PORT}` },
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
      PushManager.prototype.subscribe = async opts => { window.__appKeyLen = opts.applicationServerKey.length; cur = { endpoint: sub.endpoint, toJSON: () => sub, unsubscribe: async () => { cur = null; return true; } }; return cur; };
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

    // Manager sends a test push
    got.length = 0;
    await p.click('[data-lay=manager]'); await p.selectOption('#me', 'Avery'); await p.waitForTimeout(100);
    await p.click('[data-act=push-test]'); await p.waitForTimeout(800);
    ok('test push arrives at the push service, signed' + W, got.length === 1 && got[0].vapid, JSON.stringify(got));
    const m = got[0] && got[0].text ? JSON.parse(got[0].text) : {};
    ok('test push decrypts to the test message' + W, m.title === 'Showcall test' && /push works/.test(m.body) && m.sev === 'go', JSON.stringify(m));
    ok('manager log shows sent to 1 phone' + W, await p.locator('text=Sent to 1 phone').count());

    // Wrong key is reported, nothing sent
    got.length = 0;
    await p.evaluate(() => { const d = document.querySelector('.wpbox'); if (d) d.open = true; });
    await p.fill('[data-wpkey]', 'wrong-key-wrong-key-wrong'); await p.click('[data-act=push-test]'); await p.waitForTimeout(500);
    ok('wrong send key is reported, nothing sent' + W, got.length === 0 && await p.locator('text=send key not accepted').count());
    await p.fill('[data-wpkey]', SEND);

    // Reset demo keeps push settings
    const resetBtn = p.locator('[data-act=reset]');
    if (await resetBtn.count()) { p.once('dialog', d => d.accept()); await resetBtn.first().click(); await p.waitForTimeout(200);
      ok('reset demo keeps push settings' + W, await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('em-v2-crew-watch')); return s.push && s.push.wp && s.push.wp.key.length > 16; })); }

    // Crew opts out
    await p.click('[data-lay=floor]'); await p.selectOption('#me', 'Dana'); await p.click('[data-tab=watch]'); await p.waitForTimeout(100);
    await p.click('[data-act=wp-unsub]'); await p.waitForTimeout(400);
    const after = JSON.parse(require('fs').readFileSync(storeFile, 'utf8'));
    ok('crew opt-out removes the subscription' + W, Object.keys(after[ch] || {}).length === 0 && await p.locator('[data-act=wp-sub]').count());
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
