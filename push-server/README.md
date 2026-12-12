# Showcall push server

A small server that sends standard Web Push alerts to crew phones (and the watches paired with them), so crew get cues
with the app closed and without installing ntfy. Code only: **nothing is deployed and no account is set up.**
The company picks a host first (see "Choosing a host").

No dependencies and no build step. `webpush.mjs` does the encryption (RFC 8291) and VAPID signing (RFC 8292) with
Web Crypto only; it is checked against the RFC 8291 test vector in `tests/push.js`.

| File | What it is |
| --- | --- |
| `webpush.mjs` | Encrypts one message for one phone and signs the request. |
| `server.mjs` | The request handler (endpoints below). Host-neutral. |
| `node.mjs` | Runs it on any Node 20+ host. Keeps subscriptions in a JSON file. |
| `worker.mjs` | Runs it on Cloudflare Workers with a KV namespace. |
| `keys.mjs` | Prints a new key set. Run once on your own computer. |

## How it fits the app

1. The event manager opens **Manager view › Live push to phones & watches › Showcall push server**, enters the
   server address and the send key, and turns push on. The send key stays on that phone.
2. **Share join link with crew** now includes a link. A crew member opens it and taps **Turn on background alerts**.
   Their phone asks for notification permission, then registers with the server. They can turn it off any time
   (Watch tab).
3. From then on, cues the manager's app sends (run-of-show cues, running-late changes, huddle updates, test push) go
   to every phone on that event's channel. The service worker shows them with the same vibration patterns.

## Endpoints

| Method and path | Body | Who |
| --- | --- | --- |
| `GET /health` | | anyone |
| `GET /vapid-public-key` | | the app, to subscribe |
| `POST /subscribe` | `{ channel, subscription, oldEndpoint? }` | a crew phone, after the person taps; also when its browser rotates the subscription (the old address is removed) |
| `POST /unsubscribe` | `{ channel, endpoint }` | a crew phone |
| `POST /send` | `{ channel, title, body, sev, id }` + `Authorization: Bearer <SEND_KEY>` | the event manager's app only. Answers `{ sent, failed, removed, phones, max }`, or `429` with `Retry-After` past the send limit |
| `GET /count?channel=…` | `Authorization: Bearer <SEND_KEY>` | the event manager's app only. Read-only: `{ count, max, sendLimit, subscribeLimit, subscribeWindowMin }`, how many phones are signed up and this server's limits (the app lists them and warns at 80% full) |

## Rules it keeps

- Sends only when the manager's app calls `/send`. No schedules, retries to people, auto-replies or shift actions.
- Strips door, parking and ice codes and phone numbers again on the server (the app already does).
- Stores only push subscriptions (an endpoint URL and two keys per phone) by channel. No names, no location.
- Posts only to known browser push services (Google, Mozilla, Apple, Microsoft), never to any other address.
- Removes a phone's subscription when its push service says it has expired (404/410).
- Keeps a phone signed up when its browser rotates the push subscription: the service worker re-registers the new
  address with the server by itself (`pushsubscriptionchange`), and the app checks again each time it opens. This only
  renews the person's own earlier opt-in; turning alerts off stops it.
- Limits each channel to `SEND_LIMIT` sends a minute (default 30). Only accepted sends count. On Cloudflare Workers the
  count is kept per isolate, so treat it as a guard against floods rather than an exact quota.
- Limits each channel to `SUBSCRIBE_LIMIT` new phones per 10 minutes (default 60) and `MAX_PHONES` in all (default
  500), so someone who learns a channel name can't fill it with fake phones. Past either, `/subscribe` answers `429`
  (with `Retry-After` for the 10-minute limit). A phone already signed up, or one renewing after its browser rotated
  the subscription, never counts as new. Same per-isolate note as above on Cloudflare Workers.
- Phone counts are only shown to the event manager (`/count` needs the send key) and never include anything about the
  phones themselves.
- Big event? At the defaults about 360 new phones an hour can join one channel, up to 500. Share the join link well
  before doors, or raise `SUBSCRIBE_LIMIT` / `MAX_PHONES` in the host's settings. The manager's push box lists the
  limits this server uses and shows a warning line once a channel is 80% full.
- Answers browsers only from `ALLOW_ORIGIN` (default `https://danasmithog.github.io`).

## Settings (environment variables / host secrets)

| Name | Value |
| --- | --- |
| `VAPID_PUBLIC_KEY` | from `node push-server/keys.mjs` |
| `VAPID_PRIVATE_KEY` | from `keys.mjs`. **Secret.** Never commit it. |
| `VAPID_SUBJECT` | `mailto:` a contact email for your company |
| `SEND_KEY` | from `keys.mjs`. **Secret.** Give it only to event managers. |
| `ALLOW_ORIGIN` | the site the app is served from (comma-separated if more than one) |
| `SEND_LIMIT` | optional: sends allowed per channel per minute (default 30) |
| `SUBSCRIBE_LIMIT` | optional: new phones allowed per channel per 10 minutes (default 60) |
| `MAX_PHONES` | optional: most phones one channel can hold (default 500) |
| `PORT`, `STORE_FILE` | Node only: port (default 8787) and subscriptions file (default `subscriptions.json`) |

## Choosing a host (Dana)

Any of these can run it; each needs an account in the company's name, so the build task does not set one up.

- **A Node host** (a small VPS, Render, Railway, Fly.io and similar): `node push-server/node.mjs` with the settings above.
  Keep `STORE_FILE` on a disk that survives restarts.
- **Cloudflare Workers**: create a KV namespace, bind it as `SUBS`, add the settings as secrets, deploy `worker.mjs`.
- **Deno Deploy / Bun**: wrap `createHandler` from `server.mjs` the same way `worker.mjs` does, with a store that has
  `list`, `put` and `remove`.

Browser push itself (Google FCM for Chrome/Android, Apple for Safari, Mozilla for Firefox) has no charge and needs no
account; only the host does.

## Test locally

```
python3 -m http.server 8765 &
node tests/push.js
```

The test runs the real server against a fake push service on this machine and decrypts what arrives. Nothing leaves
the machine.
