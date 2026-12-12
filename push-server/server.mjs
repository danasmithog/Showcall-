// Showcall push server: the request handler. Host-neutral: it takes a standard Request and returns a Response,
// so node.mjs (any Node host) and worker.mjs (Cloudflare Workers) both wrap this same code.
//
// Endpoints
//   GET  /health              -> { ok: true }
//   GET  /vapid-public-key    -> { key }            the app needs this to subscribe a phone
//   POST /subscribe           { channel, subscription, oldEndpoint? }   a crew phone opts in (from the app, by the person's
//                             own tap), or re-registers after its browser rotated the subscription (oldEndpoint is dropped)
//   POST /unsubscribe         { channel, endpoint }       a crew phone opts out
//   POST /send                { channel, title, body, sev, id }   manager only: needs "Authorization: Bearer <SEND_KEY>"
//   GET  /count?channel=...   -> { count, max, sendLimit, subscribeLimit, subscribeWindowMin }
//                             manager only (same send key): how many phones are signed up and this server's limits. Read-only.
//
// Rules this server keeps
//   - It only sends when the event manager's app calls /send. Nothing is scheduled, repeated or replied to here.
//   - Door, parking and ice codes and phone numbers are stripped again on the server, as the app already does.
//   - It stores only push subscriptions (an endpoint URL and two keys per phone) by channel. No names, no location.
//   - It only posts to known browser push services, never to an arbitrary URL.
//   - Each channel may /send at most SEND_LIMIT times a minute (default 30), so a leaked send key or a stuck button
//     can't flood crew phones. Only accepted sends count, so a wrong key can't use up the manager's allowance.
//   - Each channel may take at most SUBSCRIBE_LIMIT new phones per 10 minutes (default 60) and MAX_PHONES in all
//     (default 500), so someone who learns a channel name can't fill it with fake phones. A phone that is already
//     signed up, or one renewing after its browser rotated the subscription, never counts as new.

import { sendPush } from './webpush.mjs';

const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /\.notify\.windows\.com$/, /^push\.services\.mozilla\.com$/];
const CHANNEL = /^[A-Za-z0-9_-]{8,64}$/;

export function pushSafe(t) {
  return String(t || '')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[in vault]')
    .replace(/\b(code|pin|gate|door|ice|parking|validation)\b((\s+code)|\s*[:#])*\s*(?=[A-Z0-9-]*\d)[A-Z0-9-]{3,}\b/gi, '$1 [in vault]');
}

export function validEndpoint(endpoint, extraHosts = []) {
  try {
    const u = new URL(endpoint);
    if (extraHosts.includes(u.host)) return true; // local test push service only
    return u.protocol === 'https:' && PUSH_HOSTS.some(r => r.test(u.hostname));
  } catch (e) { return false; }
}

/** In-memory store (good for tests and a single always-on process). Same async shape as the others. */
export class MemoryStore {
  constructor() { this.m = new Map(); }
  async list(ch) { return [...(this.m.get(ch) || new Map()).values()]; }
  async put(ch, sub) { const c = this.m.get(ch) || new Map(); c.set(sub.endpoint, sub); this.m.set(ch, c); return c.size; }
  async remove(ch, endpoint) { const c = this.m.get(ch); return !!(c && c.delete(endpoint)); }
}

function sameKey(a, b) { // constant-time compare for the send key
  a = String(a || ''); b = String(b || '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0 && b.length >= 16;
}

/**
 * config: { vapid: { publicKey, privateKey, subject }, sendKey, allowOrigin, store, fetchImpl?, extraPushHosts?,
 *           sendLimit?, sendWindowMs?, subscribeLimit?, subscribeWindowMs?, maxPhones?, now? }
 * extraPushHosts is for local tests only (a fake push service on localhost). now() is for tests (defaults to Date.now).
 * Create the handler once per process (or Worker isolate) so the rate limit carries across requests.
 */
export function createHandler(config) {
  const { vapid, sendKey, store } = config;
  const now = config.now || Date.now;
  // One sliding-window counter per channel. take() returns seconds to wait, or 0 when this one may go (and records it).
  function limiter(limit, windowMs) {
    const hits = new Map();
    return function take(ch) {
      const t = now(), recent = (hits.get(ch) || []).filter(x => t - x < windowMs);
      if (recent.length >= limit) { hits.set(ch, recent); return Math.max(1, Math.ceil((recent[0] + windowMs - t) / 1000)); }
      recent.push(t); hits.set(ch, recent);
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] >= windowMs) hits.delete(k);
      return 0;
    };
  }
  const sendLimit = Math.max(1, Number(config.sendLimit) || 30), sendWindowMs = Math.max(1000, Number(config.sendWindowMs) || 60000);
  const subscribeLimit = Math.max(1, Number(config.subscribeLimit) || 60), subscribeWindowMs = Math.max(1000, Number(config.subscribeWindowMs) || 600000);
  const sendCheck = limiter(sendLimit, sendWindowMs);
  const joinCheck = limiter(subscribeLimit, subscribeWindowMs);
  const maxPhones = Math.max(1, Number(config.maxPhones) || 500);
  const origins = String(config.allowOrigin || 'https://danasmithog.github.io').split(',').map(s => s.trim());
  const extra = config.extraPushHosts || [];

  return async function handle(req) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': origins.includes(origin) ? origin : origins[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Expose-Headers': 'Retry-After',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    };
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    const tooMany = (error, wait) => new Response(JSON.stringify({ error, retryAfter: wait }), { status: 429, headers: { ...cors, 'Content-Type': 'application/json', 'Retry-After': String(wait) } });
    const managerKey = () => sameKey((req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), sendKey);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'GET' && path === '/health') return json({ ok: true });
    if (req.method === 'GET' && path === '/vapid-public-key') return json({ key: vapid.publicKey });
    if (req.method === 'GET' && path === '/count') { // read-only, manager key only, so phone counts aren't public
      const ch = new URL(req.url).searchParams.get('channel') || '';
      if (!CHANNEL.test(ch)) return json({ error: 'channel must be 8-64 letters, digits, - or _' }, 400);
      if (!managerKey()) return json({ error: 'manager send key needed' }, 401);
      return json({ count: (await store.list(ch)).length, max: maxPhones, sendLimit, subscribeLimit,
        subscribeWindowMin: Math.max(1, Math.round(subscribeWindowMs / 60000)) });
    }
    if (req.method !== 'POST') return json({ error: 'not found' }, 404);

    let data;
    try {
      const text = await req.text();
      if (text.length > 8192) return json({ error: 'too large' }, 413);
      data = JSON.parse(text);
    } catch (e) { return json({ error: 'send JSON' }, 400); }
    const ch = String(data.channel || '');
    if (!CHANNEL.test(ch)) return json({ error: 'channel must be 8-64 letters, digits, - or _' }, 400);

    if (path === '/subscribe') {
      const s = data.subscription || {};
      if (!validEndpoint(s.endpoint, extra) || !s.keys || !s.keys.p256dh || !s.keys.auth) return json({ error: 'not a browser push subscription' }, 400);
      const current = await store.list(ch);
      const old = String(data.oldEndpoint || '');
      const known = current.some(x => x.endpoint === s.endpoint);
      const renewing = !!old && old !== s.endpoint && current.some(x => x.endpoint === old); // rotation, not a new phone
      if (!known && !renewing) {
        if (current.length >= maxPhones) return json({ error: 'channel is full' }, 429);
        const wait = joinCheck(ch);
        if (wait) return tooMany('too many new phones', wait);
      }
      let n = await store.put(ch, { endpoint: s.endpoint, keys: { p256dh: String(s.keys.p256dh), auth: String(s.keys.auth) } });
      // Browser rotated this phone's subscription: drop the old address so the phone isn't counted twice.
      const replaced = !!old && old !== s.endpoint && await store.remove(ch, old);
      if (replaced) n = (await store.list(ch)).length;
      return json({ ok: true, count: n, replaced }, 201);
    }
    if (path === '/unsubscribe') {
      return json({ ok: true, removed: await store.remove(ch, String(data.endpoint || '')) });
    }
    if (path === '/send') {
      if (!managerKey()) return json({ error: 'manager send key needed' }, 401);
      const wait = sendCheck(ch);
      if (wait) return tooMany('too many sends', wait);
      const sev = ['stop', 'warn', 'go'].includes(data.sev) ? data.sev : 'warn';
      const payload = {
        title: pushSafe(data.title).slice(0, 120) || 'Showcall',
        body: pushSafe(data.body).slice(0, 1000),
        sev,
        id: String(data.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || null,
      };
      const subs = await store.list(ch);
      const opts = { ttl: sev === 'stop' ? 600 : 300, urgency: sev === 'stop' ? 'high' : 'normal', topic: payload.id || undefined };
      const res = await Promise.all(subs.map(s => sendPush(s, payload, vapid, opts, config.fetchImpl)));
      let removed = 0;
      for (let i = 0; i < subs.length; i++) if (res[i].gone) { await store.remove(ch, subs[i].endpoint); removed++; }
      // phones/max let the manager's app warn when the channel is near full without an extra request.
      return json({ ok: true, sent: res.filter(r => r.ok).length, failed: res.filter(r => !r.ok && !r.gone).length, removed,
        phones: subs.length - removed, max: maxPhones });
    }
    return json({ error: 'not found' }, 404);
  };
}
