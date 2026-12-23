import type {
  Bug,
  BugPatch,
  BugStatus,
  BugStatusFilter,
  RunCase,
  Severity,
} from "../api/client.ts";

export const BUG_TITLE_MAX = 200;
export const BUG_STEPS_MAX = 5000;
export const BUG_EXPECTED_MAX = 2000;
export const BUG_ACTUAL_MAX = 2000;

export const BUG_SEVERITIES: readonly Severity[] = ["minor", "major", "critical", "blocker"];

export const BUG_STATUSES: readonly BugStatus[] = [
  "open",
  "in_progress",
  "fixed",
  "verified",
  "closed",
  "reopened",
];

export const BUG_STATUS_LABEL: Record<BugStatus, string> = {
  open: "open",
  in_progress: "in progress",
  fixed: "fixed",
  verified: "verified",
  closed: "closed",
  reopened: "reopened",
};

export const TRANSITION_LABEL: Record<BugStatus, string> = {
  open: "Open",
  in_progress: "Start work",
  fixed: "Mark fixed",
  verified: "Verify",
  closed: "Close",
  reopened: "Reopen",
};

/** The steps shown as buttons. The API also takes the reverse of every move; Undo uses those. */
export const NEXT_STEPS: Record<BugStatus, readonly BugStatus[]> = {
  open: ["in_progress"],
  in_progress: ["fixed"],
  fixed: ["verified", "reopened"],
  verified: ["closed", "reopened"],
  closed: ["reopened"],
  reopened: ["in_progress"],
};

export const STEP_BACK: Record<BugStatus, BugStatus | null> = {
  open: null,
  in_progress: "open",
  fixed: "in_progress",
  verified: "fixed",
  closed: "verified",
  reopened: "fixed",
};

export interface StatusFilterOption {
  value: "" | BugStatusFilter;
  label: string;
}

export const BUG_STATUS_FILTER_OPTIONS: readonly StatusFilterOption[] = [
  { value: "", label: "Any" },
  { value: "not_fixed", label: "not fixed yet" },
  ...BUG_STATUSES.map((status) => ({
    value: status as BugStatusFilter,
    label: BUG_STATUS_LABEL[status],
  })),
];

const VALID_STATUS_FILTERS = new Set<string>(["not_fixed", ...BUG_STATUSES]);
const VALID_SEVERITIES = new Set<string>(BUG_SEVERITIES);

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseStatusFilter(raw: unknown): "" | BugStatusFilter {
  if (typeof raw !== "string") return "";
  return VALID_STATUS_FILTERS.has(raw) ? (raw as BugStatusFilter) : "";
}

export function parseSeverityFilter(raw: unknown): "" | Severity {
  if (typeof raw !== "string") return "";
  return VALID_SEVERITIES.has(raw) ? (raw as Severity) : "";
}

export interface BugFormValues {
  title: string;
  stepsToReproduce: string;
  expected: string;
  actual: string;
  severity: Severity;
}

export type BugFieldName = keyof BugFormValues;

export type BugFieldErrors = Partial<Record<BugFieldName, string>>;

export function emptyBugForm(): BugFormValues {
  return {
    title: "",
    stepsToReproduce: "",
    expected: "",
    actual: "",
    severity: "major",
  };
}

export function bugToFormValues(bug: Bug): BugFormValues {
  return {
    title: bug.title,
    stepsToReproduce: bug.stepsToReproduce,
    expected: bug.expected,
    actual: bug.actual,
    severity: bug.severity,
  };
}

export function serializeBugForm(values: BugFormValues): string {
  return JSON.stringify({
    title: values.title,
    stepsToReproduce: values.stepsToReproduce,
    expected: values.expected,
    actual: values.actual,
    severity: values.severity,
  });
}

export function truncateToMax(value: string, max: number): string {
  if (value.length <= max) return value;
  let cut = value.slice(0, max);
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return cut;
}

/** Prefills a bug report from a failed run case (docs/pages.md, Screen: bugs). */
export function prefillFromRunCase(rc: RunCase): Omit<BugFormValues, "severity"> {
  const stepLines: string[] = [];
  const preconditions = rc.preconditions.trim();
  if (preconditions) {
    stepLines.push(`Before: ${preconditions}`);
  }
  rc.steps.forEach((step, index) => {
    stepLines.push(`${index + 1}. ${step.action}`);
  });

  return {
    title: truncateToMax(rc.title, BUG_TITLE_MAX),
    stepsToReproduce: truncateToMax(stepLines.join("\n"), BUG_STEPS_MAX),
    expected: truncateToMax(rc.expectedResult, BUG_EXPECTED_MAX),
    actual: truncateToMax(rc.note, BUG_ACTUAL_MAX),
  };
}

export function validateBugForm(values: BugFormValues): {
  valid: boolean;
  errors: BugFieldErrors;
  cleaned: BugFormValues;
} {
  const errors: BugFieldErrors = {};

  const title = values.title.trim();
  if (title.length < 1) {
    errors.title = "Title is required";
  } else if (title.length > BUG_TITLE_MAX) {
    errors.title = `Title must be at most ${BUG_TITLE_MAX} characters`;
  }

  const stepsToReproduce = values.stepsToReproduce.trim();
  if (stepsToReproduce.length < 1) {
    errors.stepsToReproduce = "Steps to reproduce are required";
  } else if (stepsToReproduce.length > BUG_STEPS_MAX) {
    errors.stepsToReproduce = `Steps to reproduce must be at most ${BUG_STEPS_MAX} characters`;
  }

  const expected = values.expected.trim();
  if (expected.length < 1) {
    errors.expected = "Expected result is required";
  } else if (expected.length > BUG_EXPECTED_MAX) {
    errors.expected = `Expected result must be at most ${BUG_EXPECTED_MAX} characters`;
  }

  const actual = values.actual.trim();
  if (actual.length < 1) {
    errors.actual = "Actual result is required";
  } else if (actual.length > BUG_ACTUAL_MAX) {
    errors.actual = `Actual result must be at most ${BUG_ACTUAL_MAX} characters`;
  }

  if (!VALID_SEVERITIES.has(values.severity)) {
    errors.severity = "Choose a valid severity";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    cleaned: {
      title,
      stepsToReproduce,
      expected,
      actual,
      severity: values.severity,
    },
  };
}

export function mapServerBugFieldErrors(fields: Record<string, string>): {
  errors: BugFieldErrors;
  mapped: boolean;
} {
  const errors: BugFieldErrors = {};
  let mapped = false;

  for (const [key, msg] of Object.entries(fields)) {
    if (
      key === "title" ||
      key === "stepsToReproduce" ||
      key === "expected" ||
      key === "actual" ||
      key === "severity"
    ) {
      errors[key] = msg;
      mapped = true;
    }
  }

  return { errors, mapped };
}

/** Only the fields that differ, so a save never puts old text over what somebody else wrote. */
export function diffBugPatch(
  desired: BugFormValues,
  existing: BugFormValues,
): BugPatch | null {
  const patch: BugPatch = {};
  if (desired.title !== existing.title) patch.title = desired.title;
  if (desired.stepsToReproduce !== existing.stepsToReproduce) {
    patch.stepsToReproduce = desired.stepsToReproduce;
  }
  if (desired.expected !== existing.expected) patch.expected = desired.expected;
  if (desired.actual !== existing.actual) patch.actual = desired.actual;
  if (desired.severity !== existing.severity) patch.severity = desired.severity;
  return Object.keys(patch).length > 0 ? patch : null;
}
