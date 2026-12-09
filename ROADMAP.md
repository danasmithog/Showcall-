# Showcall roadmap to a fully live app

The daily build task works from the top of "Next up". Move an item to "Done" with the date when it ships.
Items marked **(Dana)** need Dana to do something, such as create an account, approve a cost or flip a setting. The task never does those.

## Next up
1. Screen-reader check by a person (VoiceOver/TalkBack) of Live Mode announcements and BEO Studio rows; automated checks pass.
2. Research suggestions waiting for Dana's yes (not acted on): from 2026-11-28, replace Prismm with an uploaded floor plan, one-tap "push all later cues by N minutes" with a watch alert, a low-cost model test sheet for BEO filling; from 2026-11-29, "BEO changed" detection (push only changed lines after manager approval), FCM for push alerts, a one-page crew locator privacy notice with locked defaults; from 2026-12-05, a read-only Showcall MCP connector (next cue, who is checked into a zone; no writes), per-person locator opt-in with a "decline" that still delivers cues plus an owner-portal state notice generator (CT, ME, MN rules), and two small document models added to the BEO extraction test; from 2026-12-06, an "Ask Showcall" read-only question box for managers, NFC tap-in tags for venue zones, and Agora as a calling candidate next to Twilio; from 2026-12-07, a name check against a same-name competitor (read-only trademark search and 5 name options), a "human decides" rule and pre-use notice for zone check-ins and no-show flags (CA and CO automated-decision rules start Jan 1, 2027), and a watch-voice accuracy test (on-device vs a low-cost transcription model with zone names); from 2026-12-08, a read-only live cue feed (WebSocket + JSON) for Companion, stream decks or a venue screen, a written "no biometrics" rule for crew check-in, and renaming the SafetyCulture integration row to Mitti.
3. Cloud adapter for `store.js`: write the adapter for whichever backend Dana picks (connect/push/pull already stubbed). Ready taps and event codes need it to work across phones. **(Dana)**: pick the backend.
4. Website request form: wire it to a form endpoint. **(Dana)**: pick Formspree, Basin or a Google Form.
5. Nowsta connection research: what their API or partner program allows. Ask, don't sign up.
6. Native watch apps: a Wear OS tile and an AsteroidOS QML app, built as separate folders with build instructions.
7. Push server follow-ups: re-register a phone when the browser rotates its push subscription (`pushsubscriptionchange` in sw.js, needs the server address kept in IndexedDB); a per-channel send rate limit; "Got it" from a background push reaching the manager (needs the cloud adapter).

## Waiting on Dana
- Pick a host for the push server in `push-server/` (a Node host, or Cloudflare Workers with KV; see its README). Then run `node push-server/keys.mjs` once on your own computer, put the printed values in the host's secret settings, and enter the address and send key in Manager view › Live push. FCM/Apple push itself is free and needs no account.
- Turn on GitHub Pages: Settings › Pages › main / root.
- Pick a backend host for shared logins (Supabase, Firebase or similar). Each needs Dana's account. This is now the one thing that makes event codes work across phones: `store.js` is ready for it.
- Daily Research reports end with three suggestions each (18 open now, listed in Next up item 2; the 12-07 "human decides" rule and the 12-05 locator opt-in both touch workplace-monitoring and automated-decision laws with a Jan 1, 2027 date, so worth a look first). Reply yes on any (a comment on the report works) and the build task will pick it up.
- Check the new proposal settings with your real company name and logo on your own device (they stay in your browser, never in the repo).
- Pick a form endpoint for the website request form (Formspree, Basin or a Google Form).
- Approve any paid service before it's added.
- Security (12-07 research): make sure crew phones and laptops run Chrome 157.0.8103.50 or later (an actively exploited Chrome flaw). Nothing to change in Showcall's own code.

## Done
- 2026-12-09: Showcall push server (`push-server/`, code only, nothing deployed): standard Web Push with no extra app. Encryption and VAPID signing in plain Web Crypto (matches the RFC 8291 test vector), runs on any Node 20+ host or Cloudflare Workers. Sends only when the manager's app calls it with the send key; strips codes and phone numbers again; stores only push subscriptions by channel; posts only to known push services; drops expired phones.
- 2026-12-09: App side: Manager view › Live push has a "Showcall push server" box (address + send key, kept on that phone; ntfy can now be left empty). The crew join link opens the Watch tab with a "Turn on background alerts" button (the person's own tap; "Turn off" any time). The manager's log shows "Sent to N phones" or why it failed.
- 2026-12-09: Fixed: "Reset" in the demo bar wiped the push settings (the push card then errored until a reload); they are now kept.
- 2026-12-09: New `tests/push.js` (55 checks: RFC test vector, VAPID signature, send key, channel and endpoint rules, code stripping, 410 cleanup, full opt-in / test push / wrong key / opt-out run against a fake push service at 390 and 1300 px). Smoke 298/298; a11y adds the push box and crew opt-in, clean at 390 and 1300 px.
- 2026-12-08: Price book "Remove all N unused…" button: lists the flagged upcharge names and asks first ("Yes, remove N" / "Cancel"); only unused entries go, in-use ones are never touched, saved quotes keep their prices. Focus moves to the confirm and back.
- 2026-12-08: Smoke tests 286 -> 298 checks (asks first, Cancel keeps all, Yes removes only unused, focus); a11y check adds the confirm view, clean at 390 and 1300 px.
- 2026-12-07: Owner portal headings: one page h1 ("Showcall owner portal", screen-reader only) with h2 section titles, h3 card titles and h4 sub-headings; styles remapped so the look is unchanged.
- 2026-12-07: Price book flags upcharges on item names that no saved quote or current menu row uses ("not used by any quote", with a count note). Nothing removed automatically.
- 2026-12-07: Smoke tests 278 -> 286 checks (unused upcharge flag, kept until removed, flag clears; one h1 on every owner section); a11y clean at 390 and 1300 px.
- 2026-12-06: Renaming a quote menu item that has an upcharge now offers to carry it over to the new name ("Carry it over" / "No thanks", never automatic). The old price-book entry stays when a saved quote or another row still uses that name.
- 2026-12-06: Good · better · best cards show "incl. $N menu upgrades" when upcharges apply.
- 2026-12-06: Copied client text notes that a PDF proposal with the logo is available, when a logo is set.
- 2026-12-06: Smoke tests 256 -> 278 checks (rename carry-over yes/no/typed, upgrade totals, logo note); a11y still clean at 390 and 1300 px. Found and handled: Chrome fires focusout on a focused field removed by a re-render, so blur-based checks must wait a tick.
- 2026-12-05: Per-item menu upcharges in the price book (by item name, per serving; "+$" box on each quote menu row; priced as "Menu upgrade" lines with service charge, servings follow the template share).
- 2026-12-05: Proposal settings card: company name, contact line, logo (resized, stored on this device only), extra terms (one per line), and an option to show BEO special-plate notes word for word on the proposal and copied quote.
- 2026-12-05: BEO notes kept word for word on quote menu items; an accepted quote carries them into BEO Studio as dietary specials tied to their plates.
- 2026-12-05: Accessibility follow-ups: Live Mode no longer re-reads the Now card each sim-minute (one status region announces only beat, pause and cue changes); BEO Studio rows have numbered labels (beat, menu item, tags, special, remove buttons); owner portal price book, crew and upcharge fields keep focus while typing (focus was lost on every keystroke).
- 2026-12-05: Removed a banned word from integration size labels in the owner portal ("Large-operator" now).
- 2026-12-05: Smoke tests 216 -> 256 checks (upcharges, proposal settings and logo, notes word for word into BEO, Live Mode announcements, BEO labels); a11y check still clean at 390 and 1300 px.
- 2026-11-29: Quote builder menu from BEO templates: add items from the Gala, Wedding or Corporate template or the current BEO Studio draft (shared `templates.js`), rename, change course or remove; names copied as written. An accepted quote carries its menu into BEO Studio with counts scaled to the guest count.
- 2026-11-29: Signable proposal layout: preview and print/PDF with event details, menu and dietary key, pricing, terms, and client and company signature lines (no e-sign service; nothing sent). Company name on proposals is editable.
- 2026-11-29: Ready taps carry over when "Running late" moves a beat, marked "before the delay" until each person reconfirms; managers see ready counts per team (A/B) in Live Mode and on the Now card.
- 2026-11-29: Smoke tests extended from 102 to 216 checks: chat, tasks, games, watch voice, every owner portal section, website request form, quote menu and proposal, Ready carry-over. a11y test now covers the quote builder and proposal; fixed unfocusable scroll tables in the owner portal.
- 2026-11-28: Accessibility pass on all four pages: skip links, main landmarks, one h1 per page, labelled sliders and selects, heading order, contrast fixes, focusable BEO preview, keyboard-usable crew map pins, and the app keeps keyboard focus when it re-renders. New `tests/a11y.js` (axe-core, 30 views at 390 and 1300 px): no serious or critical issues.
- 2026-11-28: Live Mode "Ready" tap: crew tap once when set for the next beat (status only, nothing sent, undo any time); managers see "N of M ready" and who isn't, in Live Mode and on the Now card.
- 2026-11-28: Live Mode tablet layout: two columns on landscape screens 960 px and up (countdown and Ready on the left, specials on the right). Smoke tests now 102 checks incl. 1024 x 768.
- 2026-11-22: `store.js` storage layer (local adapter + cloud stub); app, owner portal and BEO Studio all read and write through it, same keys.
- 2026-11-22: Event codes: manager creates a 6-letter code (no I, L, O, U), crew join on the Shift tab. Works on one device until the cloud adapter is filled in.
- 2026-11-22: Live Mode: big-target screen with current beat, live m:ss countdown, pause in red, latest cue, "Got it" for delays, verbatim specials checklist (only points, expeditors and managers can advance it), screen kept awake, Esc to exit.
- 2026-11-22: Automated smoke tests in `tests/smoke.js` (72 checks across 390 px and 1300 px).
- 2026-11-22: Fixed phone-width top bar (the "Viewing as" picker was hidden and the layout buttons were crushed) and sideways scroll in the planner cue list and manager close-out.
- 2026-11-22: Live push through ntfy, notification "Got it" acknowledgements, service worker push handler.
- 2026-11-22: Quote builder (price book, margin, good-better-best, quote to BEO).
- 2026-11-22: Only managers can create tasks.
- 2026-11-22: AI sales desk, legal department, BEO Studio, payroll, shift management.
