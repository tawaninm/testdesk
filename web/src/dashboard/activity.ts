import type { BugStatus, DashboardActivity, Result } from "../api/client.ts";
import { BUG_STATUS_LABEL } from "../bugs/bugs.ts";
import { RESULT_LABEL } from "../run/results.ts";

const RESULT_SET_RE = /^([\s\S]+?) (pass|fail|blocked|skipped|untested) in ([\s\S]+)$/;
const CLOSED_PREFIX = "Closed ";
const MOVED_SEP = " -> ";

function fallback(actor: string, label: string): string {
  return actor ? `${actor}: ${label}` : label;
}

/**
 * Turns a server activity record into a plain English sentence.
 * Server labels may contain " in " or "Closed" inside user-supplied run names, so each pattern cuts at the first
 * match only. Any label that does not fit its expected pattern is returned as it is rather than throwing.
 */
export function formatActivitySentence(item: Pick<DashboardActivity, "kind" | "label" | "actor">): string {
  const { kind, label, actor } = item;
  if (!label) return actor;

  switch (kind) {
    case "case_edited":
      return `${actor} edited ${label}`;

    case "bug_created":
      return `${actor} reported ${label}`;

    case "result_set": {
      const match = RESULT_SET_RE.exec(label);
      if (!match) return fallback(actor, label);
      const subject = match[1];
      const rawResult = match[2] as Result;
      const runName = match[3];
      const resultWord = RESULT_LABEL[rawResult].toLowerCase();
      return `${actor} set ${subject} to ${resultWord} in ${runName}`;
    }

    case "bug_moved": {
      const sepIndex = label.indexOf(MOVED_SEP);
      if (sepIndex <= 0) return fallback(actor, label);
      const bugRef = label.slice(0, sepIndex);
      const rawStatus = label.slice(sepIndex + MOVED_SEP.length);
      if (!Object.hasOwn(BUG_STATUS_LABEL, rawStatus)) return fallback(actor, label);
      return `${actor} moved ${bugRef} to ${BUG_STATUS_LABEL[rawStatus as BugStatus]}`;
    }

    case "run_closed": {
      if (!label.startsWith(CLOSED_PREFIX) || label.length <= CLOSED_PREFIX.length) {
        return fallback(actor, label);
      }
      const runName = label.slice(CLOSED_PREFIX.length);
      return `${actor} closed ${runName}`;
    }

    default:
      return fallback(actor, label);
  }
}
