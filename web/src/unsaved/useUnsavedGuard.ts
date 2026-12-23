import { onBeforeUnmount, onMounted, type Ref } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate, type RouteLocationNormalized } from "vue-router";
import { useAuthStore } from "../stores/auth.ts";
import { useUnsavedStore } from "../stores/unsaved.ts";

export interface UnsavedGuardOptions {
  isDirty: Ref<boolean>;
  /** The question before leaving: a title, and what would be lost. */
  title: string;
  message: string;
  onDiscard: () => void;
  /** Moves inside the page that lose nothing. By default: the same route with the same params. */
  isSameTarget?: (to: RouteLocationNormalized, from: RouteLocationNormalized) => boolean;
}

function samePage(to: RouteLocationNormalized, from: RouteLocationNormalized): boolean {
  return to.name === from.name && JSON.stringify(to.params) === JSON.stringify(from.params);
}

/**
 * A page with text that is not saved yet. Leaving it, logging out and closing the tab ask first ("Keep editing" /
 * "Discard"), and when the session ends the page stays (see main.ts). The dialogs are in AppShell.
 */
export function useUnsavedGuard({ isDirty, title, message, onDiscard, isSameTarget = samePage }: UnsavedGuardOptions) {
  const auth = useAuthStore();
  const unsaved = useUnsavedStore();
  const unregister = unsaved.register({ isDirty: () => isDirty.value, title, message, discard: onDiscard });
  let allowLeaveOnce = false;

  /** For a move the page makes itself, after saving or deleting. It also closes a question that is still open. */
  function allowNextNavigation(): void {
    unsaved.answer(false);
    allowLeaveOnce = true;
  }

  function resetAllowLeave(): void {
    allowLeaveOnce = false;
  }

  async function guardNavigation(): Promise<boolean> {
    if (!auth.user || allowLeaveOnce) {
      allowLeaveOnce = false;
      return true;
    }
    return unsaved.confirmLeave();
  }

  onBeforeRouteLeave(() => guardNavigation());
  onBeforeRouteUpdate((to, from) => isSameTarget(to, from) || guardNavigation());

  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    if (!isDirty.value) return;
    event.preventDefault();
    event.returnValue = "";
  }

  onMounted(() => window.addEventListener("beforeunload", handleBeforeUnload));
  onBeforeUnmount(() => {
    window.removeEventListener("beforeunload", handleBeforeUnload);
    unregister();
  });

  return { allowNextNavigation, resetAllowLeave };
}
