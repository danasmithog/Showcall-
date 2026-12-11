// Cloudflare Workers entry for the Showcall push server (code only; nothing is deployed).
// Needs a KV namespace bound as SUBS and the secrets listed in README.md.
import { createHandler } from './server.mjs';

class KVStore { // one KV key per channel holding { endpoint: subscription }
  constructor(kv) { this.kv = kv; }
  async get(ch) { return (await this.kv.get('ch:' + ch, 'json')) || {}; }
  async list(ch) { return Object.values(await this.get(ch)); }
  async put(ch, sub) { const d = await this.get(ch); d[sub.endpoint] = sub; await this.kv.put('ch:' + ch, JSON.stringify(d), { expirationTtl: 60 * 60 * 24 * 45 }); return Object.keys(d).length; }
  async remove(ch, endpoint) { const d = await this.get(ch); if (!d[endpoint]) return false; delete d[endpoint]; await this.kv.put('ch:' + ch, JSON.stringify(d), { expirationTtl: 60 * 60 * 24 * 45 }); return true; }
}

let handle = null; // made once per isolate so the per-channel send limit carries across requests
export default {
  async fetch(request, env) {
    handle = handle || createHandler({
      vapid: { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT },
      sendKey: env.SEND_KEY,
      allowOrigin: env.ALLOW_ORIGIN,
      store: new KVStore(env.SUBS),
      sendLimit: env.SEND_LIMIT,
      subscribeLimit: env.SUBSCRIBE_LIMIT,
      maxPhones: env.MAX_PHONES,
    });
    return handle(request);
  },
};
