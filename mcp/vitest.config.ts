import { defineConfig } from "vitest/config";

// Run from the root of the repository: the API that the tools talk to reads its contract and migrations from there
export default defineConfig({
  test: {
    include: ["mcp/test/**/*.test.ts"],
    globalSetup: ["server/test/global-setup.ts"],
    testTimeout: 30_000,
    fileParallelism: false, // the throwaway database takes one connection at a time
  },
});
