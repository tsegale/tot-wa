# Tot Wa Tours & Transfers

Static marketing site plus an Express backend for the contact form. Previewed on GitHub
Pages under `/tot-wa/`, live on `tot-wa.com`; all paths are relative so both work.

## Run locally

```
npm install
cp .env.example .env   # fill in RESEND_API_KEY and CONTACT_FROM_EMAIL
npm start               # or: npm run dev (auto-restarts on change)
```

Serves the site and the API on http://localhost:3000 (or `PORT` from `.env`).
`npm run serve` serves the files statically instead (no contact API), the way GitHub
Pages does.

## Project structure

```
index.html, about.html, ...   site pages, at the repo root so GitHub Pages serves them
tour-*.html                   GENERATED tour detail pages (see below)
templates/tour.html           template for the tour detail pages
assets/css/style.css          the whole design system
assets/js/                    site scripts and data files
assets/images/                photos, generated variants, og cards (credits in CREDITS.md)
assets/fonts/                 self-hosted Abel Pro web fonts
scripts/                      build scripts (Node)
tests/ui.spec.js              Playwright + axe UI checks
tests/easyota-direct.spec.js  online transfer search against a mocked EasyOTA API
tests/server.spec.js          server.js: contact rate limit and /healthz
assets/vendor/easyota/        retired EasyOTA widget, kept for reference only (not loaded)
server.js                     Express server: pages, assets/, sitemap, POST /api/contact, /healthz
CONTENT-TODO.md               content still needed from the client
```

## Editing content

Business data lives in plain JS files under `assets/js/` and is shared by the pages and
the build scripts:

- `tours-data.js`: tour packages (prices, routes, highlights, stops, itineraries)
- `transfers-data.js`: airports, Windhoek suburbs, fares, fleet
- `site-config.js`: phone, email, addresses, hours
- `reviews-data.js`: fallback reviews if the Elfsight widget fails

Prices and fares render in the browser, so changing them needs no build. Anything else
needs a rebuild.

## Builds

The header, footer, `<head>` and a few content blocks are rendered into every page
between marker comments such as `<!-- @header -->...<!-- /@header -->`. Edit
`scripts/lib/site.js` (chrome) or `scripts/lib/blocks.js` (blocks), never the rendered
output, then rebuild.

```
npm run build          # tour pages + sitemap, then every page's shared blocks
npm run build:images   # responsive WebP variants, hero crops, og cards, manifest
```

`build:images` needs `sharp` (a dev dependency) and only writes what changed. Run it,
then `npm run build`, whenever you add or replace a photo.

## Booking

`assets/js/booking.js` validates every booking form. A valid form offers "Continue on
WhatsApp" (prefilled message) or "Send an inquiry" (prefilled contact form).

## Online transfer booking

`assets/js/easyota-direct.js` sends airport transfer searches straight to EasyOTA from
our own transfer forms (`[data-easyota-direct]`): the home Transfer tab, both forms on
the airport transfers page, and the Transfer tab of the "Book now" dialog. On success
the guest is redirected to `https://book.tot-wa.com/search/{id}`, where they pick a
vehicle, add their exact address and pay. The private transfers page keeps the
WhatsApp / inquiry handoff, and each airport form links to it for one-way private and
cross-border trips.

**Config.** On the first search, `GET /api/suppliers/book.tot-wa.com` gives the
supplier id and the Transfer product (the tab whose `productType.productName` is
`Transfer`), and `GET /api/supplierlocations/{supplierId}/true` gives the pickup and
drop-off points. Both are cached in `sessionStorage` for 10 minutes.

**Places.** Our form values map to EasyOTA locations by name, never by ID: HKIA (name
matches "Hosea Kutako"), "Eros Airport", "Windhoek" (also every Windhoek suburb and its
aliases from `transfers-data.js`) and "Dordabis". The supplier's base location ("Tot Wa
Tours and Tranfers", which points to Eros underneath) is never used, nor is any name we
don't recognise.

**What goes online.** One airport end and one Windhoek or Dordabis end, one way only
(no return leg: EasyOTA priced returns at NAD 0). Pickup and drop-off at the same place,
or airport to airport, is an inline error. Everything else (Windhoek to Dordabis,
Okahandja, "Somewhere else") goes to the WhatsApp / inquiry handoff. So does any
failure: config not loading, a network error, a non-2xx reply, or a reply without an
`id`, each with one `console.warn`.

**Time.** The search sends `{date}T{time}:00.000Z` with the local Namibian time, the
way EasyOTA's own plugin does. EasyOTA stores and shows it as-is (14:30 shows as 14:30),
so the `Z` must not be treated as UTC. While online booking is on, the pickup time is
required ("Choose a pickup time"); the search never sends a default time.

**Switches** (`BOOKING_CONFIG.easyota` in `assets/js/booking.js`):

- `onlineBooking`: `false` keeps the WhatsApp / inquiry handoff everywhere and never
  calls EasyOTA.
- `productionEnabled`: on `easyota.productionHosts` (tot-wa.com, www.tot-wa.com)
  online search also needs this `true`. Staging and preview hosts search online
  whenever `onlineBooking` is on. Flip it only after a staging search for HKIA to
  Windhoek returns a priced result (see CONTENT-TODO.md).

**Why not EasyOTA's widget.** The EasyOTA widget was replaced by `easyota-direct.js`
because of its client-side drop-off lock (plugin 1.80 forces the drop-off to the
supplier's base location, so HKIA to Windhoek can't be booked); the files in
`assets/vendor/easyota/` (with `VERSION`) are kept only for reference and are not
loaded. Never copy `easyota-form-plugin.php` or `plugin-update-checker/` from the
plugin zip (`vendor-src/`, gitignored): the PHP file contains a hardcoded GitHub access
token. `npm test` starts with `npm run test:secrets`, which fails if any tracked file
contains a GitHub token prefix. Never commit the `.js.map` source map either.

## Contact form

`POST /api/contact` validates `name`, `email`, `message` (required), `phone`, `service`
(whitelisted), `date` (YYYY-MM-DD), `pax` (1 to 50) and `route` (120 characters max)
server-side, silently drops submissions where the hidden `website` honeypot field is
filled, and sends the enquiry via [Resend](https://resend.com) to `CONTACT_TO_EMAIL`
with `reply-to` set to the submitter, plus a short confirmation email back to them.
Without JavaScript the form posts urlencoded and the server redirects back to
`contact.html` with the outcome.

`CONTACT_FROM_EMAIL` must be on a domain verified in Resend
(https://resend.com/domains). `tot-wa.com` needs to be verified there before this will
actually send.

## Deploying

Two options, step by step in [DEPLOY.md](DEPLOY.md):

- **(a) Everything on Spybitech cPanel.** `server.js` runs as a Node.js app via
  Application Manager / Passenger and also serves the static files. Same origin, so
  `contactEndpoint` stays `'api/contact'`.
- **(b) Static site anywhere, `server.js` on a subdomain** such as `api.tot-wa.com`.
  Set `contactEndpoint` in `assets/js/site-config.js` to the absolute URL
  (`'https://api.tot-wa.com/api/contact'`) and the contact form's `action` to match.
  On the server, `CORS_ORIGINS=https://tot-wa.com,https://www.tot-wa.com` restricts
  CORS to those two origins, and `SITE_ORIGIN=https://tot-wa.com` sends no-JS form
  posts back to the site.

## Tests

```
npx playwright install chromium   # once
npm test                          # secret scan, then npm run test:ui
```

Checks every page, including the generated tour pages, at 390, 820 and 1440 wide: no
horizontal overflow, no serious or critical axe violations, every button leads somewhere,
the mobile drawer, header contrast, a 13px minimum text size and no placeholder text.
Third-party requests are blocked there, so online transfer searches always fall back to
the WhatsApp / inquiry handoff.

`tests/easyota-direct.spec.js` mocks everything under `book.tot-wa.com/api` and checks the
search body for HKIA to Windhoek West, Eros to Windhoek, Windhoek to HKIA and the
dialog (one item, no `toDate`, never the base location), the redirect to
`/search/{id}`, the handoff for Okahandja and Windhoek to Dordabis, the inline errors
for airport to airport and same place, the handoff on a 500, a missing `id` or a config
failure, the sessionStorage cache, single submission on double click, and both gates
(no request to `book.tot-wa.com` on a production host while `productionEnabled` is
false, none at all with `onlineBooking` off).

`tests/server.spec.js` starts `server.js` on port 4174 with placeholder Resend settings
(they override `.env`, so tests never send email) and checks `GET /healthz` and the
contact rate limit: the 6th post from one address within 15 minutes gets 429 with the
JSON error, or, without JavaScript, a redirect to the contact page's "Too many
messages" note.
