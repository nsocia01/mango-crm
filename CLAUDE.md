# Mango Marketing CRM

Nathan is not a programmer. Explain things in plain English.
Pushing to `main` publishes the CRM within minutes, and he and Tanner use it daily.
This repository is public: no client data, backups, passwords or secret keys, ever.

## Keep it fast
- **One data request to load.** `docs/backend.js` gets every record at once. Don't add a request per collection.
- **Redraw only when something changed.** Compare new data with what's on screen first. Call `renderSoon()`, not `render()`, when data arrives, so changes that come together are drawn once.
- **Show a tap's result at once,** save in the background, and undo it if saving fails.
- **Never rebuild a box someone is typing in,** or lose their place in a scrolling list.
- **No blur, big shadows or animation on anything that stays put while scrolling.**
- No new libraries or fonts without a strong reason.

## Before pushing
If anything in `docs/*.js` changed, raise every `?v=` number in `docs/index.html` together. Otherwise browsers can mix the new page with old saved code.
Run `node speed/check.mjs` (needs Playwright). GitHub runs it on every push too.
If it fails, fix the page. Don't raise a limit in `speed/budget.json` without asking Nathan.
After adding a screen or button people use a lot, add it to `actions` in `speed/setup.mjs`.
