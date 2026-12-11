// Run the Showcall push server on any Node 20+ host:  node push-server/node.mjs
// Settings come from environment variables (see README.md). Subscriptions are kept in a JSON file.
import http from 'node:http';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { createHandler } from './server.mjs';

class FileStore {
  constructor(path) { this.path = path; this.data = null; this.saving = Promise.resolve(); }
  async load() {
    if (this.data) return this.data;
    try { this.data = JSON.parse(await readFile(this.path, 'utf8')); } catch (e) { this.data = {}; }
    return this.data;
  }
  async save() { // write to a temp file, then rename, so a crash never leaves half a file
    const body = JSON.stringify(this.data);
    this.saving = this.saving.then(() => writeFile(this.path + '.tmp', body)).then(() => rename(this.path + '.tmp', this.path));
    return this.saving;
  }
  async list(ch) { const d = await this.load(); return Object.values(d[ch] || {}); }
  async put(ch, sub) { const d = await this.load(); (d[ch] = d[ch] || {})[sub.endpoint] = sub; await this.save(); return Object.keys(d[ch]).length; }
  async remove(ch, endpoint) { const d = await this.load(); const had = !!(d[ch] && d[ch][endpoint]); if (had) { delete d[ch][endpoint]; await this.save(); } return had; }
}

const env = process.env;
for (const k of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'SEND_KEY']) {
  if (!env[k]) { console.error(`Missing ${k}. Run "node push-server/keys.mjs" once and set the values it prints.`); process.exit(1); }
}
const handle = createHandler({
  vapid: { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT },
  sendKey: env.SEND_KEY,
  allowOrigin: env.ALLOW_ORIGIN,
  store: new FileStore(env.STORE_FILE || 'subscriptions.json'),
  extraPushHosts: env.TEST_PUSH_HOST ? [env.TEST_PUSH_HOST] : [],
  sendLimit: env.SEND_LIMIT,
  subscribeLimit: env.SUBSCRIBE_LIMIT,
  maxPhones: env.MAX_PHONES,
});

const port = Number(env.PORT || 8787);
http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, {
      method: req.method, headers: req.headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    });
    const r = await handle(request);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"error":"server error"}');
  }
}).listen(port, () => console.log(`Showcall push server on port ${port}`));
