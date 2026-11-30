import { defineConfig } from 'cypress';

const baseUrl = process.env.E2E_PLAYGROUND_BASE_URL || 'http://localhost:4000';

export default defineConfig({
  env: {
    PLAYGROUND_BASE_URL: baseUrl,
  },
  e2e: {
    baseUrl,
    supportFile: 'cypress/support/e2e.ts',
    specPattern: 'cypress/e2e/**/*.cy.{js,jsx,ts,tsx}',
    video: false,
    chromeWebSecurity: false,
    retries: {
      runMode: 2,
      openMode: 0,
    },
    defaultCommandTimeout: 10000,
    // Runs in the Electron browser bundled with Cypress. Chrome 158 refuses the storage reset Cypress 13 sends
    // between specs, so a run stops at its second spec with "* is not a valid URL"
    // (cypress-io/cypress#35195). Return to 'chrome' when Cypress is upgraded to a release with the fix (#1246).
    defaultBrowser: 'electron',
  },
});
