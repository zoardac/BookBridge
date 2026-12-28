# BookBridge for Firefox • test build

Use a desktop Firefox 140+ profile signed in to BookBridge, Tennessee READS through Hendersonville, and the Amazon account that manages both kids. Check the account before starting. This prototype recognizes a specific household and cannot verify that the signed-in library card and Amazon login belong to you.

## Install

1. Apply this patch to the repository with the checkout update already installed. Run the statement in `supabase/delivery.sql` in Supabase before the Vercel deployment. No new secrets or Gmail changes are needed.
2. After the production deployment, enter `about:debugging#/runtime/this-firefox` in Firefox. Click **Load Temporary Add-on** and choose this folder’s manifest.json. Reload https://bookbridge-gilt.vercel.app/ and confirm Firefox permits the extension on all four sites. Load it again after restarting Firefox.
3. For a first test, finish saving access for The Firefly Code in Amazon. If it already has a borrowed, unshared record in BookBridge, use **Share with Orri**. The extension should check the existing switch without toggling it. If there's no record, skip this test.
4. Pick a fresh, available request from Orri that you actually want to borrow. **Approve & Deliver** starts a real checkout. Stay with the browser and keep the dashboard open. Avoid interacting with checkout tabs while it runs. The manual buttons are still available.
5. Check the loan due date against READS, verify Amazon Kids access and sync the physical reader. Shared means Amazon Kids showed access. The extension cannot verify the device downloaded the loan.

## What can go wrong

The extension relies on English page text and visible controls. The signed-in pages were modeled from screenshots. Site changes, different subtitles, a custom duration menu, an expired login, a blocked popup, a new Amazon tab without an opener, or unrecognized switch markup can interrupt the flow. It only acts on the two expected profile labels and never intentionally changes Solvei’s switch. The original purchase request stays separate.

Use **Stop** on the initiating BookBridge tab to cancel future steps. Stopping does not reverse a click already sent. If a tab fails to load, wait up to three minutes for the session to expire. Check READS Loans before trying again. If borrowed already, complete Read now with Kindle and Get Library Book manually as needed. Record the loan in BookBridge if missing. Open https://parents.amazon.com/settings/add-content?isChildSelected=false and verify the book, Orri’s switch and Solvei’s unchanged setting. Use **Done** then **Mark shared** in BookBridge. Do not approve a paid Amazon order.

The extension uses browser session storage for the active request, tab IDs and progress. It uses no cookie API, never saves a redemption URL and sends no telemetry. No background polling for new requests. Remove it from about:debugging to revert to manual checkout.

## Local checks

Run `npm test` and `npm run build`. For the optional mocked-page smoke test install Playwright separately, install its Chromium browser, then run `node tests/firefox.cjs`. These simulated tests do not sign in, make purchases or initiate real loans.
