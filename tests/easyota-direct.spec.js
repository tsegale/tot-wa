// Online transfer search (assets/js/easyota-direct.js). Everything under
// book.tot-wa.com/api is mocked with page.route, so these run without the
// live API, and the search results page is a stub.
const { test, expect } = require('@playwright/test');

const API = 'https://book.tot-wa.com/api/';
const SEARCH = 'https://book.tot-wa.com/search/';
const HINT = "You'll add your exact address on the next page.";

const location = (id, name, locationId) => ({ id, name, location: { id: locationId, name } });
// The base location comes first and shares Eros Airport's location.id, the
// way EasyOTA lists it. It must never be used.
const BASE = location('sl-base', 'Tot Wa Tours and Tranfers', 'loc-eros');
const EROS = location('sl-eros', 'Eros Airport', 'loc-eros');
const HKIA = location('sl-hkia', 'Hosea Kutako International Airport', 'loc-hkia');
const WINDHOEK = location('sl-windhoek', 'Windhoek', 'loc-windhoek');
const DORDABIS = location('sl-dordabis', 'Dordabis', 'loc-dordabis');

const SUPPLIER = {
  cosmetics: { supplierId: 'supplier-test' },
  tabs: [
    { id: 'tab-carhire', tabName: 'Private Transfers', productType: { id: 'product-carhire', productName: 'Car Hire' } },
    { id: 'tab-transfer', tabName: 'Airport Transfers', productType: { id: 'product-transfer', productName: 'Transfer' } },
  ],
  locations: [BASE],
};

function futureDate(days = 30) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

// Mocks book.tot-wa.com. `create` answers POST itineraries/create.
// Returns a log of every API call and of every create body.
async function mockEasyota(page, { create = (route) => route.fulfill({ json: { id: 'search-123' } }) } = {}) {
  const log = { calls: [], creates: [] };
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(API)) {
      const path = url.slice(API.length);
      log.calls.push(path);
      if (path === `suppliers/book.tot-wa.com`) return route.fulfill({ json: SUPPLIER });
      if (path === 'supplierlocations/supplier-test/true') return route.fulfill({ json: [BASE, EROS, HKIA, WINDHOEK, DORDABIS] });
      if (path === 'itineraries/create' && request.method() === 'POST') {
        log.creates.push(request.postDataJSON());
        return create(route);
      }
      return route.fulfill({ status: 404, json: {} });
    }
    if (url.startsWith(SEARCH)) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Search</title>' });
    if (url.startsWith('http://localhost') || /fonts\.(googleapis|gstatic)\.com/.test(url)) return route.continue();
    return route.abort();
  });
  return log;
}

// Fills the home Transfer tab and submits it.
async function bookHome(page, { pickup = 'Hosea Kutako Intl. (HKIA)', dropoff, date = futureDate(), time = '14:30', pax = '3' }) {
  const form = page.locator('#home-transfer');
  await form.locator('#tf-from').selectOption({ label: pickup });
  await form.locator('#tf-to').fill(dropoff);
  await page.keyboard.press('Escape');
  await form.locator('#tf-date').fill(date);
  await form.locator('#tf-time').fill(time);
  await form.locator('#tf-pax').fill(pax);
  await form.locator('button[type="submit"]').click();
  return { date, time, pax };
}

function expectRoute(body, { from, to, date, time, adults }) {
  expect(body.supplierId).toBe('supplier-test');
  expect(body.fromDate).toBe(`${date}T${time}:00.000Z`);
  expect(body).not.toHaveProperty('toDate');
  expect(body.items).toHaveLength(1);
  const [item] = body.items;
  expect(item).not.toHaveProperty('toDate');
  expect(item).toEqual({
    fromDate: `${date}T${time}:00.000Z`,
    productType: { id: 'product-transfer' },
    origin: { id: from.location.id },
    destination: { id: to.location.id },
    originSupplierLocation: { id: from.id, location: { id: from.location.id } },
    destinationSupplierLocation: { id: to.id, location: { id: to.location.id } },
    adults,
    children: 0,
    passengers: [],
  });
  expect(JSON.stringify(body)).not.toContain(BASE.id);
}

test.describe('online transfer search', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('HKIA to "Windhoek West" searches HKIA to Windhoek and redirects to the results', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/index.html');
    await expect(page.locator('#home-transfer .form-hint')).toHaveText(HINT);
    const { date, time } = await bookHome(page, { dropoff: 'Windhoek West' });
    await page.waitForURL(`${SEARCH}search-123`);
    expect(log.creates).toHaveLength(1);
    expectRoute(log.creates[0], { from: HKIA, to: WINDHOEK, date, time, adults: 3 });
  });

  test('Eros Airport to Windhoek uses Eros Airport, never the base location', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/index.html');
    const { date, time } = await bookHome(page, { pickup: 'Eros Airport', dropoff: 'Windhoek', pax: '2' });
    await page.waitForURL(`${SEARCH}search-123`);
    expect(log.creates).toHaveLength(1);
    expectRoute(log.creates[0], { from: EROS, to: WINDHOEK, date, time, adults: 2 });
  });

  test('Windhoek to HKIA keeps the direction', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/airport-transfers.html');
    await page.locator('#fields-departure-tab').click();
    const form = page.locator('#fields-departure');
    await expect(form.locator('.form-hint')).toHaveText(HINT);
    const date = futureDate();
    await form.locator('#dt-from').fill('Windhoek');
    await page.keyboard.press('Escape');
    await form.locator('#dt-airport').selectOption({ label: 'Hosea Kutako Intl. (HKIA)' });
    await form.locator('#dt-date').fill(date);
    await form.locator('#dt-time').fill('05:15');
    await form.locator('#dt-pax').fill('4');
    await form.locator('button[type="submit"]').click();
    await page.waitForURL(`${SEARCH}search-123`);
    expect(log.creates).toHaveLength(1);
    expectRoute(log.creates[0], { from: WINDHOEK, to: HKIA, date, time: '05:15', adults: 4 });
  });

  test('the booking dialog searches online too', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/about.html');
    await page.locator('.site-header .nav-cta').click();
    const form = page.locator('#bd-transfer');
    await expect(form.locator('.form-hint')).toHaveText(HINT);
    const date = futureDate();
    await form.locator('#bd-tf-from').selectOption({ label: 'Hosea Kutako Intl. (HKIA)' });
    await form.locator('#bd-tf-to').fill('dordabis');
    await page.keyboard.press('Escape');
    await form.locator('#bd-tf-date').fill(date);
    await form.locator('#bd-tf-time').fill('09:45');
    await form.locator('#bd-tf-pax').fill('2');
    await form.locator('button[type="submit"]').click();
    await page.waitForURL(`${SEARCH}search-123`);
    expectRoute(log.creates[0], { from: HKIA, to: DORDABIS, date, time: '09:45', adults: 2 });
  });

  test('"Okahandja" as drop-off opens the handoff without calling EasyOTA', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/index.html');
    await bookHome(page, { dropoff: 'Okahandja' });
    const handoff = page.locator('#handoffDialog');
    await expect(handoff).toBeVisible();
    const wa = decodeURIComponent(await handoff.locator('[data-handoff="whatsapp"]').getAttribute('href'));
    expect(wa).toContain('From: Hosea Kutako Intl. (HKIA). To: Okahandja.');
    expect(log.creates).toEqual([]);
    expect(log.calls).toEqual([]);
  });

  test('Windhoek to Dordabis goes to the handoff', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/index.html');
    await bookHome(page, { pickup: 'Windhoek hotel or lodge', dropoff: 'Dordabis' });
    await expect(page.locator('#handoffDialog')).toBeVisible();
    expect(log.creates).toEqual([]);
  });

  test('HKIA to Eros Airport shows an inline error and sends nothing', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/index.html');
    await bookHome(page, { dropoff: 'Eros Airport' });
    const dropoff = page.locator('#tf-to');
    await expect(dropoff).toHaveAttribute('aria-invalid', 'true');
    await expect(dropoff).toBeFocused();
    await expect(page.locator('#tf-to-error')).toHaveText('Choose Windhoek or Dordabis. For airport to airport trips, send us an inquiry');
    await expect(page.locator('#handoffDialog')).toHaveCount(0);
    expect(log.creates).toEqual([]);
  });

  test('an empty pickup time shows an inline error and sends nothing', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/index.html');
    await expect(page.locator('#tf-time')).toHaveAttribute('required', '');
    await bookHome(page, { dropoff: 'Windhoek West', time: '' });
    const time = page.locator('#tf-time');
    await expect(time).toHaveAttribute('aria-invalid', 'true');
    await expect(time).toBeFocused();
    await expect(page.locator('#tf-time-error')).toHaveText('Choose a pickup time');
    await expect(page.locator('#handoffDialog')).toHaveCount(0);
    expect(log.calls).toEqual([]);
  });

  test('the same place at both ends shows an inline error', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.goto('/index.html');
    await bookHome(page, { pickup: 'Eros Airport', dropoff: 'Eros Airport' });
    await expect(page.locator('#tf-to-error')).toHaveText("Pickup and drop-off can't be the same place");
    expect(log.creates).toEqual([]);
  });

  for (const [name, create] of [
    ['a 500 from create', (route) => route.fulfill({ status: 500, json: { error: 'boom' } })],
    ['a create response without an id', (route) => route.fulfill({ json: {} })],
    ['config failing to load', null],
  ]) {
    test(`${name}: the handoff opens prefilled, no navigation`, async ({ page }) => {
      const warnings = [];
      page.on('console', (msg) => { if (msg.type() === 'warning') warnings.push(msg.text()); });
      const log = await mockEasyota(page, create ? { create } : {});
      if (!create) await page.route(`${API}suppliers/**`, (route) => route.fulfill({ status: 503, json: {} }));
      await page.goto('/index.html');
      await bookHome(page, { dropoff: 'Windhoek West' });
      const handoff = page.locator('#handoffDialog');
      await expect(handoff).toBeVisible();
      const wa = decodeURIComponent(await handoff.locator('[data-handoff="whatsapp"]').getAttribute('href'));
      expect(wa).toContain('Service: Airport transfer. From: Hosea Kutako Intl. (HKIA). To: Windhoek West.');
      expect(await handoff.locator('[data-handoff="inquiry"]').getAttribute('href')).toMatch(/^contact\.html\?service=airport-transfer&route=/);
      expect(page.url()).toMatch(/^http:\/\/localhost:\d+\/index\.html$/);
      expect(log.creates).toHaveLength(create ? 1 : 0);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('EasyOTA search unavailable');
    });
  }

  test('config is cached in sessionStorage across page loads', async ({ page }) => {
    const log = await mockEasyota(page, { create: (route) => route.fulfill({ status: 500, json: {} }) });
    await page.goto('/index.html');
    await bookHome(page, { dropoff: 'Windhoek' });
    await expect(page.locator('#handoffDialog')).toBeVisible();
    await page.goto('/index.html');
    await bookHome(page, { dropoff: 'Windhoek' });
    await expect(page.locator('#handoffDialog')).toBeVisible();
    expect(log.calls.filter((c) => c.startsWith('suppliers/'))).toHaveLength(1);
    expect(log.calls.filter((c) => c.startsWith('supplierlocations/'))).toHaveLength(1);
    expect(log.creates).toHaveLength(2);
  });

  test('a double click on submit sends exactly one search', async ({ page }) => {
    const log = await mockEasyota(page, {
      create: async (route) => {
        await new Promise((resolve) => { setTimeout(resolve, 400); });
        return route.fulfill({ json: { id: 'search-123' } });
      },
    });
    await page.goto('/index.html');
    const form = page.locator('#home-transfer');
    await form.locator('#tf-to').fill('Windhoek West');
    await page.keyboard.press('Escape');
    await form.locator('#tf-date').fill(futureDate());
    await form.locator('#tf-time').fill('14:30');
    const submit = form.locator('button[type="submit"]');
    await submit.dblclick();
    await expect(submit).toHaveAttribute('aria-busy', 'true');
    await page.waitForURL(`${SEARCH}search-123`);
    expect(log.creates).toHaveLength(1);
  });
});

test.describe('online transfer search: gates', () => {
  // Serves the local site as https://tot-wa.com, optionally rewriting
  // booking.js, so the production gate sees a production hostname.
  async function asProduction(page, rewrite = (js) => js) {
    await page.route('https://tot-wa.com/**', async (route) => {
      const url = route.request().url().replace('https://tot-wa.com', 'http://localhost:4173');
      const response = await route.fetch({ url });
      if (!url.includes('/assets/js/booking.js')) return route.fulfill({ response });
      return route.fulfill({ response, body: rewrite(await response.text()) });
    });
  }

  test('production host with productionEnabled false: nothing goes to book.tot-wa.com', async ({ page }) => {
    const bookHost = [];
    page.on('request', (request) => { if (request.url().includes('book.tot-wa.com')) bookHost.push(request.url()); });
    await mockEasyota(page);
    await asProduction(page);
    await page.goto('https://tot-wa.com/index.html');
    expect(await page.evaluate(() => BOOKING_CONFIG.easyota.productionEnabled)).toBe(false);
    await expect(page.locator('#home-transfer .form-hint')).toHaveCount(0);
    await bookHome(page, { dropoff: 'Windhoek West' });
    await expect(page.locator('#handoffDialog')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(bookHost).toEqual([]);
  });

  test('production host with productionEnabled true: searches online', async ({ page }) => {
    const log = await mockEasyota(page);
    await asProduction(page, (js) => js.replace('productionEnabled: false,', 'productionEnabled: true,'));
    await page.goto('https://tot-wa.com/index.html');
    await bookHome(page, { dropoff: 'Windhoek West' });
    await page.waitForURL(`${SEARCH}search-123`);
    expect(log.creates).toHaveLength(1);
  });

  test('onlineBooking false: the handoff, no hint, no API calls', async ({ page }) => {
    const log = await mockEasyota(page);
    await page.route('**/assets/js/booking.js', async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace('onlineBooking: true,', 'onlineBooking: false,');
      return route.fulfill({ response, body });
    });
    await page.goto('/index.html');
    await expect(page.locator('#home-transfer .form-hint')).toHaveCount(0);
    await bookHome(page, { dropoff: 'Eros Airport' });
    // Airport to airport is not an error while online booking is off.
    await expect(page.locator('#handoffDialog')).toBeVisible();
    expect(log.calls).toEqual([]);
  });
});
