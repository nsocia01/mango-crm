# Google review tool

Texts a business's customers a thank-you, then a review request, then one reminder if they didn't open the link. Drafts and posts replies to Google reviews. Runs by itself on Supabase; no Claude chat or browser has to be open.

**Status: built and tested against a local database. Not deployed, and never run against real Twilio, Google or Claude accounts.** Built from Nathan's description and written summaries of Adam Erhart's video (https://www.youtube.com/watch?v=rgwR8qjbxRM), not the video itself.

| File | What it is |
|---|---|
| `supabase/review-tool.sql` | Tables. Only CRM members can read them. |
| `supabase/functions/review-tool/engine.js` | Who gets which text, and when |
| `supabase/functions/review-tool/core.js` | What happens on each run |
| `supabase/functions/review-tool/index.ts` | Web addresses, Twilio, Google and Claude connections |
| `review-tool/review-page.html` | Goes on the business's own website; the link in each text |
| `review-tool/practice.html` | Practice screen. Build with `node review-tool/build.mjs out.html` |

## Rules it keeps
- Nobody is texted without permission, after STOP, twice with the same message, or outside 9 AM to 8 PM (noon on Sundays) in the business's time zone.
- Everyone gets the same request. Never add a step that sends only happy customers to Google: Google's policy bans it.
- No gifts or discounts for reviews.
- A business starts in practice mode (`live = false`): everything is written down, nothing is sent.
- 1 to 3 star replies always wait for a person. Google requires the owner's permission before replies are automated.

## Tests
`DATABASE_URL=postgres://...local test database... DENO=path/to/deno node --test review-tool/*.test.mjs` (needs `npm i --no-save postgres@3.4.7`). Never point it at the CRM's database: it deletes rows.

## Turning it on (needs Nathan's and Tanner's yes)
1. Run `supabase/review-tool.sql` in the CRM's Supabase project.
2. Deploy `review-tool` with JWT checks off (it has its own keys) and set its secrets: `TICK_SECRET`, `PUBLIC_URL` (the function's full address), `ANTHROPIC_API_KEY`, `TWILIO_SID`, `TWILIO_TOKEN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`. Secrets never go in this public repository.
3. Schedule it: turn on `pg_cron` and `pg_net`, store the secret with `select vault.create_secret('...', 'review_tick');`, then
   ```sql
   select cron.schedule('review-tool', '*/5 * * * *', $$ select net.http_post(
     url := 'https://pmfzasxbjbwjfllejvhb.supabase.co/functions/v1/review-tool/tick',
     headers := jsonb_build_object('x-tick-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'review_tick')),
     body := '{}'::jsonb) $$);
   ```
4. Per business: register it for texting with Twilio, point its number's incoming messages to `/sms`, put `review-page.html` on its site as `review/index.html`, add a row to `review_businesses`, test in practice mode, then set `live = true`.
5. Google replies need Google's approval of our API request and manager access to the business's profile.

## Not built yet
A CRM tab to add customers and approve replies.
