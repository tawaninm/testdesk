import type { Pool } from "pg";
import type { components } from "../../../shared/api.ts";
import { listRecentActivity } from "../repositories/activityRepository.ts";
import { countOpenBugsBySeverity } from "../repositories/bugRepository.ts";
import { OPEN_BUG_STATUSES } from "./bugStatus.ts";
import { listRecentRuns } from "./runService.ts";

export type Dashboard = components["schemas"]["Dashboard"];

const RECENT_RUNS_LIMIT = 5;
const RECENT_ACTIVITY_LIMIT = 10;

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function getDashboard(pool: Pool, projectId: string): Promise<Dashboard> {
  const [recentRuns, severityRows, activityRows] = await Promise.all([
    listRecentRuns(pool, projectId, RECENT_RUNS_LIMIT),
    countOpenBugsBySeverity(pool, projectId, OPEN_BUG_STATUSES),
    listRecentActivity(pool, projectId, RECENT_ACTIVITY_LIMIT),
  ]);

  const openBugsBySeverity: Dashboard["openBugsBySeverity"] = {
    minor: 0,
    major: 0,
    critical: 0,
    blocker: 0,
  };
  for (const row of severityRows) {
    openBugsBySeverity[row.severity] = Number(row.count);
  }

  return {
    recentRuns,
    openBugsBySeverity,
    activity: activityRows.map((row) => ({
      kind: row.kind,
      label: row.label,
      actor: row.actor,
      at: toIsoString(row.at),
    })),
  };
}
