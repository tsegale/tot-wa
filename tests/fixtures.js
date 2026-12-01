// Shared Playwright fixture: every page starts with all third-party
// requests aborted (Google Fonts, Elfsight, Google Maps, anything not served
// by the local test server), so results never depend on the network.
//
// Playwright tries the most recently registered route first, so a test that
// mocks a host itself (page.route for book.tot-wa.com, or tot-wa.com served
// from localhost) still wins over this catch-all.
const base = require('@playwright/test');

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;

const test = base.test.extend({
  page: async ({ page }, use) => {
    await page.route((url) => !LOCAL.test(url.href), (route) => route.abort());
    await use(page);
  },
});

module.exports = { test, expect: base.expect };
