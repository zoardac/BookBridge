# BookBridge

A private, single-household dashboard for Amazon Kids requests and Tennessee READS. Approvals record a family decision. A parent checks age suitability and format, borrows the ebook, selects Read with Kindle, claims the loan on Amazon and shares it in the [Parent Dashboard](https://parents.amazon.com/). Declining in BookBridge only archives the request here. Amazon purchase requests remain separate.

## Upgrade from the initial release

Before deploying this version run the single statement in `supabase/checkout.sql` in your existing Supabase project. It adds a nullable timestamp without modifying existing rows. Keep your current Apps Script and settings. If you revert the code, leave the column in place.

Available matches open Tennessee READS after approval is saved. If the browser blocks new tabs, use Back to return. For waitlisted or unconfirmed titles, open the listing separately and use Watch to monitor availability. Keep the Amazon purchase request separate. A checkout, hold and purchase are different actions.

Borrowed books appear in both Requests and Bookshelf until a parent confirms sharing. Older active loans start unconfirmed. Mark shared records a parent confirmation only, not a delivery receipt from the Kindle. Use Undo sharing to correct a mistake. Neither undo action changes Amazon or library records. Refresh before acting on another parent's changes.

## Try the interface first

Use Node 24 and npm. In the project root run `npm ci`, then `npm run dev` and open [localhost](http://localhost:3000). With both public Supabase values absent, development uses fictional sample books in local storage. Reset demo clears those changes. Production never falls back to sample data. Run `npm test` and `npm run build` for checks.

## Deploy to your own accounts

1. In a fresh [Supabase project](https://supabase.com/dashboard), open SQL Editor. Run the entire contents of `supabase/setup.sql` once. This creates public.books and the ingestion function. Browser accounts have no direct table access. Keep this project dedicated to your household.
2. Enable Google in Supabase Authentication → Providers. In [Google Cloud](https://console.cloud.google.com/auth/clients), create a Web application OAuth client. Copy the exact callback URL shown by Supabase into Google's authorized redirect URIs. Paste the client ID and client secret into the Supabase provider settings. If the Google app is in testing, add the parent accounts as test users. Disable unused providers and account linking. [Supabase Google guide](https://supabase.com/docs/guides/auth/social-login/auth-google).
3. Put the extracted files at the root of the private GitHub repository, including .gitignore, package.json and package-lock.json. Keep any existing .git directory. Inspect existing file conflicts before replacing anything. Commit to main. The integration folder contains code only. Keep all actual values out of GitHub.
4. Import the repository in [Vercel](https://vercel.com/new). Use Next.js, root ./ and default build and output settings. Add the five values below for Production. For local live testing copy .env.example to .env.local and populate it separately. Do not expose production keys to untrusted preview builds.
5. Deploy. Copy the stable production URL into Supabase Authentication → URL Configuration as the Site URL. Allow the exact production origin with a trailing slash as a redirect URL. Use the final canonical domain, including www if relevant. Add http://localhost:3000/ only for local live testing. Redeploy after changing environment variables.
6. Sign in as an allowed parent. An empty Requests screen is normal before sync. Both parents see the same records. The refresh icon fetches stored records. It does not query the catalog. On iPhone, open the production URL in Safari and use Share → Add to Home Screen. Network access is required.

| Vercel variable | Value |
| --- | --- |
| NEXT_PUBLIC_SUPABASE_URL | Project URL from Supabase Connect |
| NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | Publishable key from Supabase API Keys |
| SUPABASE_SECRET_KEY | Server-only Supabase secret key with service access |
| FAMILY_EMAILS | Comma-separated Google email addresses for authorized parents |
| SYNC_SECRET | A new random value generated locally with `openssl rand -hex 32` |

Only the two NEXT_PUBLIC values belong in browser code. Mark server secrets sensitive in Vercel. The server verifies the Supabase user and email allowlist for each family API request. A successful Google login alone grants no book access. The separate sync credential can ingest requests, read watched books and update their availability. Rotate it in both places if it leaks.

## Upgrade existing watch alerts

Replace just BookBridge.gs in your existing project. Save and run installHourlyWatchlist once as the owner. This replaces the daily watcher without modifying Gmail sync. Run checkBookBridgeWatchlist to check now. A confirmed change to available sends a review link, never a checkout. On a signed-in dashboard the watched title appears first. Larger lists rotate in batches of 20.

## Connect the existing Apps Script

1. Use KindleRequests v3.5 and keep its existing checkRequests trigger. Add a script file named BookBridge in the **same private Apps Script project**. Paste `integration/BookBridge.gs` into that file. It uses the v3.5 parser, identifier lookup and artwork helpers.
2. Under Project Settings → Script Properties, add BOOKBRIDGE_URL (production HTTPS origin, no trailing slash or path) and SYNC_SECRET (same random value as Vercel). Never put the Supabase secret key in Apps Script. Keep project editor access private.
3. Run `installBookBridge` once from the Gmail account that owns the existing automation. This tests the connection, creates two separate triggers and immediately imports matching messages from the previous seven days. It does not resend the original notifications. If KindleRequests is installed but checkRequests is missing, install that email trigger separately.
4. Refresh the dashboard. Compare titles and readers with Gmail. Use Watch to enable hourly rechecks for a title. When a watched item changes to available the script emails its owner. Use Approve & open for an available Kindle title. After actual checkout and the Kindle claim, Borrowed · open Amazon records the loan and opens the Parent Dashboard. Mark shared after enabling the book for the correct child. Mark finished keeps its history. Undo loan removes the associated estimate. Savings counts the Amazon price on confirmed loans once per title/author in the selected view. This is an estimate, not confirmed money saved.
5. Run `syncBookBridge` to check new Gmail messages on demand, or `checkBookBridgeWatchlist` for a manual recheck. Run `stopBookBridge` to remove just the two dashboard triggers. To fully disconnect, remove the two Script Properties and rotate the Vercel sync secret. Database records remain until you delete them in Supabase.

## Upgrade to identifier-first matching

Deploy the web patch, then replace both Apps Script files with the corresponding files from integration. Retain your script properties and existing triggers. No SQL migration or Firefox update is required for this backend change.

KindleRequests extracts unambiguous ASINs and valid ISBNs from Amazon request messages and uses the public READS Advanced Search identifier field. It verifies the title, author, edition and Kindle format on the resulting media page. Exact IDs are stored and rechecked directly; inventory is never cached. When no identifier can be resolved, conservative title/series matching remains a fallback. An explicit identifier miss cannot authorize an alternative Kindle edition. Some Amazon emails may not expose an identifier. Existing records can recover identifiers from the original recent email using its hashed source.

Run testIdentifierLookup for a read-only catalog smoke test (Firefly Code: 2640556; Bears in the Night: 525299, not Kindle-compatible). Run inspectBookIdentifiers to see which identifiers are actually present in recent request emails. Run retryUnmatchedBooks to update existing unmatched records without approving or borrowing them. The installed Firefox extension still performs its original independent verification and may pause on a title or author variant.

## Metadata fallback for requests without identifiers

When a request lacks a usable ASIN or ISBN and the strict catalog lookup cannot match it, v3.5 queries Open Library with only the public book title and author. It inspects edition-level records explicitly marked electronic, checks author and ISBN, and excludes print ISBNs. Unnumbered collection labels can be corroborated by a separate matching title/author/publisher edition. Numbered volumes and format labels (including graphic novels) require direct edition evidence. Ambiguous or incomplete metadata is not auto-matched. A single candidate electronic ISBN must then resolve through READS identifier search and pass the independent catalog checks. This identifies a verified library edition; it cannot prove the Amazon ASIN when the email does not contain one.

Google Books is an optional supplementary metadata source: add a BOOKS_API_KEY script property if you have enabled that API and configured a key. Google Books quota errors do not stop the Open Library path. No key is required for Open Library; no email body, account identifiers, reader names or approval links are sent to either metadata source. Requests are bounded; only the existing catalog ID and availability go to the application.

After replacing both Apps Script files, run testMetadataLookup (read only). The Berenstain Bears in the Dark should resolve using ISBN 9780449812587 to media ID 993340, subject to live catalog response. Run retryUnmatchedBooks to recheck stored unmatched requests. The current Firefox extension's exact title verification is unchanged; it may require manual completion for a series suffix variant even after the catalog matches.

## Limits and troubleshooting

- Only enable sync if you want the reader's first name, title, author, request date, price, availability, catalog ID, artwork URL and a hashed message identifier processed on Vercel and stored in Supabase. Gmail contents, credentials and Amazon review links stay out of the payload. Covers load from Amazon or OverDrive. Both providers can see image requests.
- Sync scans up to 100 Gmail threads and processes up to 20 new messages per 15-minute run. Successful messages are skipped. Failed messages retry while inside the seven-day window. Same reader, title and author within seven days are grouped. Reader filters come from the Amazon email. Look over results if names or subtitles are ambiguous.
- Watchlist processes the 20 least recently checked entries per hourly run. Larger lists rotate. An inconclusive recheck retains the last known result. The catalog parser depends on public OverDrive markup and its first search page. Your signed-in library may differ. Check live availability before borrowing. The dashboard loads up to the Supabase API row limit (typically 1,000 most recent entries).
- HTTP 401 usually means mismatched sync secrets. 403 on sign-in means check the Google provider and FAMILY_EMAILS. A redirect or HTML response on sync often means an incorrect domain or Vercel deployment protection. Use the production domain that serves the API directly. Check SQL setup and keys for HTTP 500. Never post keys or request headers in issue reports.
- The local tests cover database permissions, duplicate requests, the sync payload, watch notifications, and savings. Verify Google sign-in, authorization, and the first sync on your own deployment before relying on it.
