import axe from "axe-core";
import { defineConfig } from "cypress";

export default defineConfig({
  video: false,
  screenshotOnRunFailure: true,
  defaultCommandTimeout: 8_000, // password hashing is slow on purpose, and slower on a busy machine
  e2e: {
    baseUrl: process.env.API_URL ?? "http://localhost:4173",
    specPattern: "cypress/e2e/**/*.cy.ts",
    supportFile: "cypress/support/e2e.ts",
    viewportWidth: 1280,
    viewportHeight: 800,
    setupNodeEvents(on) {
      on("task", { axeSource: () => axe.source });
    },
  },
});
