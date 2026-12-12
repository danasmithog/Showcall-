# Showcall

Every cue, every crew member, on time. Showcall turns a BEO into a live run of show that calls each cue to the crew's phones and watches.

- **Install on a phone:** open https://danasmithog.github.io/Showcall-/app.html in Chrome (Android) and tap ⋮ › Install app, or in Safari (iPhone) tap Share › Add to Home Screen.
- **Website:** https://danasmithog.github.io/Showcall-/
- **Owner portal:** https://danasmithog.github.io/Showcall-/owner.html

The demo runs on a sample gala with generic names. Demo data stays on each device; it works offline after the first open.


## Tests

Serve the folder (`python3 -m http.server 8765`) and run `node tests/smoke.js` (needs Playwright). It checks every page for errors and walks the main flows at phone and desktop widths. `node tests/push.js` checks the push server (`push-server/`) and the app's background-alerts opt-in end to end on this machine; `node tests/a11y.js` runs the accessibility check; `node tests/sweep.js` opens every owner portal section and app view at 360, 390 and 1300 px and names anything that makes the page scroll sideways.
