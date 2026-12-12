# Deploying tot-wa.com

Launch runs on the WhatsApp / inquiry handoff. Online transfer booking stays off on
tot-wa.com (`BOOKING_CONFIG.easyota.productionEnabled: false` in
`assets/js/booking.js`) until EasyOTA has live rates; see CONTENT-TODO.md, "EasyOTA".

## 1. Build

On your machine, from the repo root:

```
npm ci
npm run build          # tour pages, sitemap, shared page blocks
npm test               # secret scan + Playwright; must pass before uploading
```

Run `npm run build:images` before `npm run build` only if photos changed. Commit the
build output: the pages are served exactly as they are in the repo.

## 2. Pick a hosting option

**(a) Everything on Spybitech cPanel (recommended).** `server.js` runs as a Node.js
app through cPanel's Application Manager (Passenger) and serves both the static site
and `POST /api/contact`. One host, same origin, no CORS.

1. Upload the files listed in step 3 to the application root, e.g. `~/tot-wa`
   (not `public_html`: `server.js` only serves the pages and `assets/`, never `.env`
   or `node_modules`).
2. Application Manager: register the app with that root, startup file `server.js`,
   Node.js 20 or newer, and the domain `tot-wa.com`.
3. Run "Ensure dependencies" (or `npm ci --omit=dev` in the app root over SSH).
4. Set the environment variables from step 4 in the app's settings, then restart it.
   Passenger supplies `PORT` itself.

**(b) Static site anywhere, `server.js` on a subdomain.** Upload the static files to
any static host, and run `server.js` (as in (a)) on e.g. `api.tot-wa.com`. Then:

1. In `assets/js/site-config.js`, set `contactEndpoint` to
   `'https://api.tot-wa.com/api/contact'`, and set the `action` of `#contactForm` in
   `/contact` to the same URL (used when JavaScript is off).
2. On the API server, set `CORS_ORIGINS=https://tot-wa.com,https://www.tot-wa.com`
   and `SITE_ORIGIN=https://tot-wa.com`. Only those two origins may call the API;
   no-JS form posts are redirected back to `SITE_ORIGIN`.
3. Rebuild, test and upload.

## 3. Files to upload

Static site (both options):

- every `*.html` file at the repo root (including the generated `tour-*.html`)
- `assets/` (`assets/vendor/easyota/` can be left out: it is not loaded)
- `robots.txt`, `sitemap.xml`

Option (a) also needs `server.js`, `package.json` and `package-lock.json` in the same
folder.

Pages are linked without the extension (`about`, `contact`, `./` for home). server.js
serves those paths and answers the old `*.html` addresses with a 301 to the clean one,
so existing bookmarks and search results keep working. GitHub Pages resolves the clean
paths on its own.

Never upload: `.env`, `node_modules/`, `tests/`, `test-results/`, `scripts/`,
`templates/`, `vendor-src/`, `resources/`, the `.otf` font sources, or any `*.md` file.

## 4. Environment variables for `server.js`

Set these in cPanel (or in a `.env` next to `server.js`, never committed). The
contact form sends email through Resend's API, not SMTP, so there are no SMTP
settings.

| Variable | Required | Value |
| --- | --- | --- |
| `RESEND_API_KEY` | yes | Resend API key (https://resend.com/api-keys) |
| `CONTACT_FROM_EMAIL` | yes | `Tot Wa Website <website@tot-wa.com>`; the domain must be verified in Resend |
| `CONTACT_TO_EMAIL` | no | where inquiries go; defaults to `info@tot-wa.com` |
| `PORT` | no | set by Passenger on cPanel; 3000 locally |
| `CORS_ORIGINS` | option (b) only | `https://tot-wa.com,https://www.tot-wa.com` |
| `SITE_ORIGIN` | option (b) only | `https://tot-wa.com` |

Without `RESEND_API_KEY` or `CONTACT_FROM_EMAIL` the server starts, logs a warning,
and the contact form answers with an error asking guests to email info@tot-wa.com.

**Built in, nothing to set.** `POST /api/contact` allows 5 posts per IP per 15 minutes;
the 6th gets "Too many messages. Please try again later, or email info@tot-wa.com."
(429 for JavaScript clients, the same note on `/contact` without JavaScript). The
server trusts exactly one proxy hop (`trust proxy` 1) to read the visitor's IP from
`X-Forwarded-For`, which matches cPanel's Apache / Passenger. If you put another proxy
or CDN (e.g. Cloudflare) in front, raise that number in `server.js`, or every visitor
shares the CDN's IP and one rate-limit bucket. JSON and form bodies are capped at 20 kB.

**Resend domain records.** At GoDaddy, add only the records Resend lists for
tot-wa.com: the `send.` subdomain records (its MX and SPF TXT) and the DKIM TXT
record. Never edit or merge the root SPF record (`@` TXT `v=spf1 ...`): it belongs to
Microsoft 365, and changing it can break mail delivery for every @tot-wa.com mailbox.

## 5. DNS at GoDaddy

Change **only** these two records:

- `@` A record: the cPanel server's IP (option a) or the static host's IP (option b).
- `www`: CNAME to `@` (or the static host's target), or an A record with the same IP.

For option (b), add a new `api` record pointing to the server running `server.js`.

**Never touch** the MX records, `autodiscover`, the SPF TXT record, the SRV records,
the Microsoft Teams / Intune CNAMEs (`lyncdiscover`, `sip`, `enterpriseregistration`,
`enterpriseenrollment`), or the `book` CNAME (EasyOTA). Resend's records are new
records only (see step 4).

Lower the TTL on `@` and `www` a day before the switch if you want a fast rollback.

## 6. Smoke test after the switch

On `https://tot-wa.com`, in a private window:

- [ ] Every page loads over HTTPS, and `https://www.tot-wa.com` works too.
- [ ] `https://tot-wa.com/healthz` (or `https://api.tot-wa.com/healthz` for option b)
      returns `ok`. Point your uptime monitor (e.g. UptimeRobot) at it.
- [ ] Contact form: send a test inquiry. It arrives at `CONTACT_TO_EMAIL` with the
      trip details, and the confirmation email arrives at the sender.
- [ ] Contact form with JavaScript off: it posts and lands back on
      `/contact` with the "Message sent" note.
- [ ] Every "Check availability" button opens "How would you like to continue?",
      and both its WhatsApp and inquiry links carry the details:
  - [ ] home: Transfer tab and Tour & safari tab
  - [ ] "Book now" dialog (header): Transfer, Tour & safari and Activity tabs
  - [ ] airport transfers: "Airport to address" and "Address to airport"
  - [ ] private transfers: "Within Namibia" and "Cross-border"
  - [ ] each tour page's booking panel
- [ ] No transfer form shows "You'll add your exact address on the next page." (that
      line appears only while online booking is on).
- [ ] Email still works for @tot-wa.com mailboxes (MX untouched).
- [ ] `https://book.tot-wa.com` still loads (the `book` CNAME untouched).
