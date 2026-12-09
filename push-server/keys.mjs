// Make the keys the push server needs. Run once on your own computer:  node push-server/keys.mjs
// It prints them; nothing is saved or sent anywhere. Keep the private key and send key secret
// (put them in your host's secret settings, never in this repo).
import { generateVapidKeys, b64u } from './webpush.mjs';

const v = await generateVapidKeys();
const sendKey = b64u(crypto.getRandomValues(new Uint8Array(24)));
console.log(`VAPID_PUBLIC_KEY=${v.publicKey}
VAPID_PRIVATE_KEY=${v.privateKey}
VAPID_SUBJECT=mailto:you@example.com
SEND_KEY=${sendKey}

Change VAPID_SUBJECT to a contact email for your company. Paste SEND_KEY into the Showcall app
(Manager view > Live push > Showcall push server) on the event manager's phone only.`);
