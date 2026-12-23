import { defineStore } from "pinia";
import { ref } from "vue";
import type { TourName } from "../tour/steps.ts";

const STORAGE_KEY = "testdesk.tour";
const OFF = "off";

/** The tours this browser has seen; null when it cannot remember them, and then nobody is shown one again and again. */
function readSeen(): string[] | null {
  try {
    return (window.localStorage.getItem(STORAGE_KEY) ?? "").split(",").filter(Boolean);
  } catch {
    return null;
  }
}

function writeSeen(names: string[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, names.join(","));
  } catch {
    // Blocked storage: readSeen says so on the next page.
  }
}

/** Which tour is open. Pages offer theirs when they are ready to be shown; TourGuide draws it. */
export const useTourStore = defineStore("tour", () => {
  const active = ref<TourName | null>(null);

  /** Opens it on the first visit only, and never over a question the user is answering. */
  function offer(name: TourName): void {
    const seen = readSeen();
    if (!seen || seen.includes(OFF) || seen.includes(name) || document.querySelector("dialog[open]")) return;
    active.value = name;
  }

  function start(name: TourName): void {
    active.value = name;
  }

  function finish(): void {
    const seen = readSeen() ?? [];
    if (active.value && !seen.includes(active.value)) writeSeen([...seen, active.value]);
    active.value = null;
  }

  /** "Skip tour" is meant for all of them; the Tour button still starts one. */
  function skip(): void {
    writeSeen([OFF]);
    active.value = null;
  }

  /** The page is gone: this tour is offered again next time. */
  function leave(): void {
    active.value = null;
  }

  return { active, offer, start, finish, skip, leave };
});
