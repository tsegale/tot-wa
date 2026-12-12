// Tot Wa site server: serves the static site and the contact form API.
require('dotenv').config({ quiet: true });

const express = require('express');
const fs = require('fs');
const path = require('path');
const { rateLimit } = require('express-rate-limit');
const { Resend } = require('resend');

const PORT = process.env.PORT || 3000;
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const CONTACT_TO_EMAIL = process.env.CONTACT_TO_EMAIL || 'info@tot-wa.com';
const CONTACT_FROM_EMAIL = process.env.CONTACT_FROM_EMAIL;
// Deploy option (b): the static site is hosted elsewhere and this server
// runs on its own subdomain. CORS_ORIGINS lists the site origins allowed to
// call the API; SITE_ORIGIN is where no-JS form posts are redirected back
// to. Both stay unset when this server also serves the site (option a).
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
const SITE_ORIGIN = (process.env.SITE_ORIGIN || '').replace(/\/+$/, '');

if (!RESEND_API_KEY) {
  console.warn('[contact] RESEND_API_KEY is not set. POST /api/contact will return an error until it is configured.');
}
if (!CONTACT_FROM_EMAIL) {
  console.warn('[contact] CONTACT_FROM_EMAIL is not set. POST /api/contact will return an error until it is configured.');
}

const resend = RESEND_API_KEY ? new Resend(RESEND_API_KEY) : null;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Services the inquiry form offers. Anything else is rejected.
const SERVICES = {
  'airport-transfer': 'Airport transfer',
  'private-transfer': 'Private transfer',
  tour: 'Tour or safari',
  'custom-tour': 'Custom tour',
  activity: 'Activity',
  'event-transfer': 'Event transfer',
  'vehicle-rental': 'Vehicle rental',
  other: 'Something else',
};

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function isRealDate(value) {
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const str = (value) => (typeof value === 'string' ? value.trim() : '');

// Validates the fields the contact form actually collects: name, email,
// message required; phone, service, date, pax and route optional. Trims and
// length-caps everything so a bad actor can't send a multi-megabyte payload
// through as "spam filtering".
function validateContactPayload(body) {
  const name = str(body.name);
  const email = str(body.email);
  const phone = str(body.phone);
  const message = str(body.message);
  const service = str(body.service);
  const date = str(body.date);
  const paxRaw = typeof body.pax === 'number' ? String(body.pax) : str(body.pax);
  const route = str(body.route);

  const errors = [];
  if (!name) errors.push('Name is required.');
  else if (name.length > 200) errors.push('Name is too long.');

  if (!email) errors.push('Email is required.');
  else if (email.length > 254 || !EMAIL_RE.test(email)) errors.push('Enter a valid email address.');

  if (phone.length > 40) errors.push('Phone number is too long.');

  if (!message) errors.push('Message is required.');
  else if (message.length > 5000) errors.push('Message is too long.');

  if (service && !Object.hasOwn(SERVICES, service)) errors.push('Choose a service from the list.');
  if (date && (!DATE_RE.test(date) || !isRealDate(date))) errors.push('Enter the date as YYYY-MM-DD.');
  let pax = null;
  if (paxRaw) {
    pax = /^\d+$/.test(paxRaw) ? Number(paxRaw) : NaN;
    if (!Number.isInteger(pax) || pax < 1 || pax > 50) errors.push('Travelers must be a whole number from 1 to 50.');
  }
  if (route.length > 120) errors.push('Route is too long (120 characters at most).');

  return { errors, values: { name, email, phone, message, service, date, pax, route } };
}

// JS clients get JSON; a no-JS form post expects a page, so it is sent back
// to the contact page, which reads the outcome (sent, error or limited) from
// the query string.
function reply(req, res, status, payload, outcome) {
  if (req.is('application/x-www-form-urlencoded')) {
    return res.redirect(303, `${SITE_ORIGIN}/contact?${outcome}=1#inquiry`);
  }
  return res.status(status).json(payload);
}

// 5 contact posts per IP per 15 minutes, with the standard RateLimit
// headers. Every post counts, including rejected and honeypot ones.
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next, options) => reply(req, res, options.statusCode, {
    ok: false,
    error: 'Too many messages. Please try again later, or email info@tot-wa.com.',
  }, 'limited'),
});

const app = express();

// cPanel's Apache / Passenger proxy sits in front of this app: req.ip comes
// from the one X-Forwarded-For hop it adds.
app.set('trust proxy', 1);

// Only the listed origins get CORS headers; any other cross-origin call is
// refused by the browser.
app.use('/api', (req, res, next) => {
  const origin = req.get('Origin');
  const allowed = Boolean(origin) && CORS_ORIGINS.includes(origin);
  if (allowed) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Accept');
    res.set('Access-Control-Max-Age', '600');
  }
  res.vary('Origin');
  if (req.method === 'OPTIONS') return res.sendStatus(allowed ? 204 : 403);
  return next();
});

app.use(express.json({ limit: '20kb' }));
// The inquiry form posts urlencoded when JavaScript is unavailable.
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
// The site lives at the repo root (so GitHub Pages can serve it), but only
// ./assets and the root-level .html pages are web-servable. server.js,
// package.json, .env, node_modules etc. stay off-limits, which is why this
// is not a plain express.static on __dirname.
const PAGES = new Set(fs.readdirSync(__dirname).filter((file) => file.endsWith('.html')));

// Uptime monitoring.
app.get('/healthz', (req, res) => {
  res.type('text/plain').send('ok');
});

app.use('/assets', express.static(path.join(__dirname, 'assets')));

for (const file of ['robots.txt', 'sitemap.xml']) {
  app.get(`/${file}`, (req, res, next) => {
    res.sendFile(path.join(__dirname, file), (err) => {
      if (err) next(err);
    });
  });
}

// Pages are served at clean URLs: /about serves about.html and / serves
// index.html. The old .html addresses (and /index) answer with a permanent
// redirect to the clean one, query string kept, so bookmarks and search
// results carry over.
app.get('/{:page}', (req, res, next) => {
  const requested = req.params.page;
  if (requested === undefined) return sendPage(res, next, 'index.html');

  const legacy = requested.endsWith('.html');
  const name = legacy ? requested.slice(0, -'.html'.length) : requested;
  if (!PAGES.has(`${name}.html`)) return next();

  if (legacy || name === 'index') {
    const query = req.originalUrl.slice(req.path.length);
    return res.redirect(301, `/${name === 'index' ? '' : name}${query}`);
  }
  return sendPage(res, next, `${name}.html`);
});

function sendPage(res, next, file) {
  res.sendFile(path.join(__dirname, file), (err) => {
    if (err) next(err);
  });
}

app.post('/api/contact', contactLimiter, async (req, res) => {
  const body = req.body || {};
  const respond = (status, payload) => reply(req, res, status, payload, payload.ok ? 'sent' : 'error');

  // Honeypot: a hidden field real visitors never see or fill. Bots that
  // auto-fill every input on the form will fill it, so a non-empty value
  // means spam. Respond as if it succeeded, so the bot has no signal to
  // adapt to, but don't actually send anything.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return respond(200, { ok: true });
  }

  const { errors, values } = validateContactPayload(body);
  if (errors.length) {
    return respond(400, { ok: false, error: errors[0], errors });
  }

  if (!resend || !CONTACT_FROM_EMAIL) {
    console.error('[contact] Submission received but Resend is not configured (missing RESEND_API_KEY or CONTACT_FROM_EMAIL).');
    return respond(500, {
      ok: false,
      error: "The contact form isn't set up yet. Please email info@tot-wa.com directly.",
    });
  }

  const { name, email, phone, message, service, date, pax, route } = values;

  // Trip details sit at the top of the internal email as a small table.
  const tripRows = [
    service ? ['Service', SERVICES[service]] : null,
    date ? ['Date', date] : null,
    pax ? ['Travelers', String(pax)] : null,
    route ? ['Route or tour', route] : null,
  ].filter(Boolean);
  const contactRows = [['Name', name], ['Email', email], phone ? ['Phone', phone] : null].filter(Boolean);
  const tableHtml = (rows) => `<table cellpadding="6" style="border-collapse:collapse;font-family:sans-serif;font-size:14px">${rows
    .map(([k, v]) => `<tr><th align="left" style="border-bottom:1px solid #ddd">${escapeHtml(k)}</th><td style="border-bottom:1px solid #ddd">${escapeHtml(v)}</td></tr>`)
    .join('')}</table>`;

  try {
    const { error } = await resend.emails.send({
      from: CONTACT_FROM_EMAIL,
      to: CONTACT_TO_EMAIL,
      replyTo: email,
      subject: `New website enquiry from ${name}`,
      text: [
        ...tripRows.map(([k, v]) => `${k}: ${v}`),
        tripRows.length ? '' : null,
        ...contactRows.map(([k, v]) => `${k}: ${v}`),
        '',
        message,
      ].filter((line) => line !== null).join('\n'),
      html: [
        tripRows.length ? tableHtml(tripRows) : '',
        tableHtml(contactRows),
        `<p style="font-family:sans-serif;font-size:14px;white-space:pre-wrap">${escapeHtml(message)}</p>`,
      ].join('<br>'),
    });
    if (error) throw new Error(error.message || 'Resend rejected the message.');
  } catch (err) {
    console.error('[contact] Failed to send notification email:', err);
    return respond(502, {
      ok: false,
      error: "Couldn't send your message right now. Please try again, or email info@tot-wa.com directly.",
    });
  }

  // The enquiry has already reached info@tot-wa.com at this point, so a
  // failed confirmation email is logged, not surfaced as a request failure.
  try {
    const { error } = await resend.emails.send({
      from: CONTACT_FROM_EMAIL,
      to: email,
      subject: "We've got your message - Tot Wa",
      text: `Hi ${name},\n\nThanks for getting in touch with Tot Wa. We've received your message and will reply within one business day.\n\nIf it's urgent, call or WhatsApp us on +264 81 600 8766.\n\nTot Wa Tours & Transfers`,
    });
    if (error) console.warn('[contact] Notification sent, but confirmation email failed:', error);
  } catch (err) {
    console.warn('[contact] Notification sent, but confirmation email failed:', err);
  }

  return respond(200, { ok: true });
});

app.listen(PORT, () => {
  console.log(`Tot Wa server listening on http://localhost:${PORT}`);
});
