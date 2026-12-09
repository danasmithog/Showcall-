// Showcall Web Push sender: message encryption (RFC 8291, aes128gcm per RFC 8188) and VAPID (RFC 8292).
// No dependencies. Uses only Web Crypto, so the same file runs on Node 20+, Deno, Bun and Cloudflare Workers.
// Nothing in here reads keys from disk or the network; the caller passes them in.

const te = new TextEncoder();
const subtle = globalThis.crypto.subtle;

export function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// P-256 key helpers. A public key is the 65-byte uncompressed point (0x04 | x | y); a private key is the 32-byte d.
function jwkFor(pub, priv) {
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('public key must be a 65-byte uncompressed P-256 point');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  if (priv) jwk.d = b64u(priv);
  return jwk;
}
async function hkdf(salt, ikm, info, length) {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** Make a new VAPID key pair. Returns base64url strings: publicKey (65 bytes) and privateKey (32 bytes). */
export async function generateVapidKeys() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const jwk = await subtle.exportKey('jwk', kp.privateKey);
  return { publicKey: b64u(pub), privateKey: jwk.d };
}

/**
 * Encrypt one push message for one subscription (RFC 8291). Returns the request body bytes.
 * subscription: { endpoint, keys: { p256dh, auth } } as the browser's PushSubscription.toJSON() gives it.
 * `test` lets the RFC test vector pin the sender key pair and salt; leave it out in real use.
 */
export async function encrypt(plaintext, subscription, test) {
  const uaPublic = unb64u(subscription.keys.p256dh);
  const authSecret = unb64u(subscription.keys.auth);
  let asPublic, asPrivateKey;
  if (test) {
    asPublic = unb64u(test.asPublic);
    asPrivateKey = await subtle.importKey('jwk', jwkFor(asPublic, unb64u(test.asPrivate)), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPublic = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
    asPrivateKey = kp.privateKey;
  }
  const uaKey = await subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivateKey, 256));
  const ikm = await hkdf(authSecret, ecdhSecret, concat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = test ? unb64u(test.salt) : globalThis.crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const body = typeof plaintext === 'string' ? te.encode(plaintext) : new Uint8Array(plaintext);
  const record = concat(body, new Uint8Array([2])); // 0x02 = last (and only) record, no padding
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, record));
  const rs = 4096;
  const header = concat(salt, new Uint8Array([rs >>> 24, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255, 65]), asPublic);
  return concat(header, ct);
}

/** VAPID Authorization header value for one push service origin (RFC 8292). Valid for 12 hours. */
export async function vapidAuth(endpoint, vapid, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(te.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: vapid.subject })));
  const pub = unb64u(vapid.publicKey);
  const key = await subtle.importKey('jwk', jwkFor(pub, unb64u(vapid.privateKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(head + '.' + claims)));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`;
}

/**
 * Send one push. Returns { ok, status, gone } where gone=true means the subscription has expired
 * (404/410) and should be removed. Never throws on HTTP errors; network errors come back as status 0.
 * opts: { ttl (seconds, default 300), urgency ('very-low'|'low'|'normal'|'high'), topic (<=32 base64url chars) }
 */
export async function sendPush(subscription, payload, vapid, opts = {}, fetchImpl = globalThis.fetch) {
  const body = await encrypt(typeof payload === 'string' ? payload : JSON.stringify(payload), subscription);
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Content-Encoding': 'aes128gcm',
    TTL: String(opts.ttl ?? 300),
    Urgency: opts.urgency || 'normal',
    Authorization: await vapidAuth(subscription.endpoint, vapid),
  };
  if (opts.topic) headers.Topic = String(opts.topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  try {
    const r = await fetchImpl(subscription.endpoint, { method: 'POST', headers, body });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
  } catch (e) {
    return { ok: false, status: 0, gone: false, error: String(e && e.message || e) };
  }
}
