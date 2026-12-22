// Gives the integration tests an empty database with every migration applied.
import type { TestProject } from "vitest/node";
import { startThrowawayDb } from "./throwaway-db.ts";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    poolMax: number;
  }
}

export default async function setup(project: TestProject) {
  const { url, poolMax, stop } = await startThrowawayDb();
  project.provide("databaseUrl", url);
  project.provide("poolMax", poolMax);
  return stop;
}
