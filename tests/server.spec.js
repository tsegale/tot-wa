// server.js: contact endpoint rate limit and the health check. Runs against
// the server.js instance from playwright.config.js. Every contact post here
// is invalid (empty body), so it is rejected before Resend is called.
//
// The server trusts one proxy hop, so each test sends its own
// X-Forwarded-For address and gets its own rate-limit bucket.
const { test, expect } = require('./fixtures');

const SERVER = 'http://localhost:4174';
const LIMIT_ERROR = 'Too many messages. Please try again later, or email info@tot-wa.com.';

test('GET /healthz returns 200 ok', async ({ request }) => {
  const response = await request.get(`${SERVER}/healthz`);
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe('ok');
});

test('the 6th contact post in the window gets 429 with the JSON error', async ({ request }) => {
  const headers = { 'X-Forwarded-For': '203.0.113.10', Accept: 'application/json' };
  for (let i = 0; i < 5; i += 1) {
    const response = await request.post(`${SERVER}/api/contact`, { headers, data: {} });
    expect(response.status()).toBe(400);
    expect(response.headers()['ratelimit-policy']).toBeTruthy();
  }
  const limited = await request.post(`${SERVER}/api/contact`, { headers, data: {} });
  expect(limited.status()).toBe(429);
  expect(limited.headers().ratelimit).toBeTruthy();
  expect(await limited.json()).toEqual({ ok: false, error: LIMIT_ERROR });

  // Another address is unaffected.
  const other = await request.post(`${SERVER}/api/contact`, {
    headers: { ...headers, 'X-Forwarded-For': '203.0.113.11' },
    data: {},
  });
  expect(other.status()).toBe(400);
});

test('a limited no-JS post redirects to the contact page note', async ({ request, page }) => {
  const headers = { 'X-Forwarded-For': '203.0.113.20' };
  const post = () => request.post(`${SERVER}/api/contact`, { headers, form: { name: '' }, maxRedirects: 0 });
  for (let i = 0; i < 5; i += 1) {
    const response = await post();
    expect(response.status()).toBe(303);
    expect(response.headers().location).toBe('/contact?error=1#inquiry');
  }
  const limited = await post();
  expect(limited.status()).toBe(303);
  expect(limited.headers().location).toBe('/contact?limited=1#inquiry');

  await page.goto('/contact?limited=1#inquiry', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#formNote')).toHaveText(LIMIT_ERROR);
});

test('pages are served at clean URLs', async ({ request }) => {
  for (const url of ['/', '/about', '/contact', '/tour-5-day-northbound']) {
    const response = await request.get(`${SERVER}${url}`, { maxRedirects: 0 });
    expect(response.status(), url).toBe(200);
    expect(response.headers()['content-type'], url).toContain('text/html');
  }
});

test('old .html URLs redirect permanently to the clean ones', async ({ request }) => {
  const cases = {
    '/about.html': '/about',
    '/contact.html?service=custom-tour': '/contact?service=custom-tour',
    '/index.html': '/',
    '/index': '/',
  };
  for (const [from, to] of Object.entries(cases)) {
    const response = await request.get(`${SERVER}${from}`, { maxRedirects: 0 });
    expect(response.status(), from).toBe(301);
    expect(response.headers().location, from).toBe(to);
  }
});

test('unknown pages and private files stay 404', async ({ request }) => {
  for (const url of ['/nope', '/nope.html', '/server.js', '/package.json', '/server']) {
    const response = await request.get(`${SERVER}${url}`, { maxRedirects: 0 });
    expect(response.status(), url).toBe(404);
  }
});
