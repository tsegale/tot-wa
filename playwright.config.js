// UI checks for the static site, plus server checks for server.js. The site
// is served as plain files by http-server (the same way GitHub Pages serves
// it); server.js runs on its own port for tests/server.spec.js only.
const { defineConfig } = require('@playwright/test');

const PORT = 4173;
const SERVER_PORT = 4174;

module.exports = defineConfig({
  testDir: 'tests',
  timeout: 60000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  webServer: [
    {
      command: `npx http-server . -p ${PORT} -c-1 -s`,
      url: `http://localhost:${PORT}/index.html`,
      reuseExistingServer: !process.env.CI,
    },
    {
      // Placeholder Resend settings override any real ones in .env (dotenv
      // never overrides variables that are already set), so no test can
      // send email. Never reused: a running dev server may hold real keys.
      command: 'node server.js',
      url: `http://localhost:${SERVER_PORT}/healthz`,
      reuseExistingServer: false,
      env: {
        PORT: String(SERVER_PORT),
        RESEND_API_KEY: 're_test_placeholder',
        CONTACT_FROM_EMAIL: 'Test <test@example.invalid>',
        CONTACT_TO_EMAIL: 'test@example.invalid',
        CORS_ORIGINS: '',
        SITE_ORIGIN: '',
      },
    },
  ],
});
