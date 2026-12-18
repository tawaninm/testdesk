import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      // unit: pure functions, no database
      { test: { name: "unit", include: ["server/src/**/*.test.ts"] } },
      // int: the Express app through Supertest against a real Postgres (CI service, or PGlite on this machine)
      {
        test: {
          name: "int",
          include: ["server/test/**/*.test.ts"],
          globalSetup: ["server/test/global-setup.ts"],
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
