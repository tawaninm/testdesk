import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate, type RouteLocationNormalized } from "vue-router";
import { useAuthStore } from "../stores/auth.ts";

export interface UnsavedGuardOptions {
  isDirty: Ref<boolean>;
  onDiscard: () => void;
  isSameTarget?: (to: RouteLocationNormalized, from: RouteLocationNormalized) => boolean;
}

/** Prompts with "Keep editing" / "Discard" before leaving a form with unsaved text. */
export function useUnsavedGuard(options: UnsavedGuardOptions) {
  const auth = useAuthStore();
  const discardDialogOpen = ref(false);
  const keepEditingRef = ref<HTMLButtonElement | null>(null);

  let pendingResolve: ((discard: boolean) => void) | null = null;
  let allowLeaveOnce = false;

  function focusKeepEditing(): void {
    keepEditingRef.value?.focus();
  }

  function askDiscard(): Promise<boolean> {
    if (pendingResolve) {
      pendingResolve(false);
      pendingResolve = null;
    }
    discardDialogOpen.value = true;
    return new Promise<boolean>((resolve) => {
      pendingResolve = resolve;
    });
  }

  function handleKeepEditing(): void {
    discardDialogOpen.value = false;
    const resolve = pendingResolve;
    pendingResolve = null;
    resolve?.(false);
  }

  function handleConfirmDiscard(): void {
    discardDialogOpen.value = false;
    const resolve = pendingResolve;
    pendingResolve = null;
    resolve?.(true);
  }

  function allowNextNavigation(): void {
    handleKeepEditing();
    allowLeaveOnce = true;
  }

  function resetAllowLeave(): void {
    allowLeaveOnce = false;
  }

  async function guardNavigation(): Promise<boolean> {
    if (!auth.user || allowLeaveOnce || !options.isDirty.value) {
      allowLeaveOnce = false;
      return true;
    }
    const discard = await askDiscard();
    if (discard) {
      options.onDiscard();
    }
    return discard;
  }

  onBeforeRouteLeave(() => guardNavigation());

  onBeforeRouteUpdate((to, from) => {
    if (options.isSameTarget?.(to, from)) {
      return true;
    }
    return guardNavigation();
  });

  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    if (!options.isDirty.value) return;
    event.preventDefault();
    event.returnValue = "";
  }

  onMounted(() => {
    window.addEventListener("beforeunload", handleBeforeUnload);
  });

  onBeforeUnmount(() => {
    window.removeEventListener("beforeunload", handleBeforeUnload);
    if (pendingResolve) {
      pendingResolve(false);
      pendingResolve = null;
    }
  });

  return {
    discardDialogOpen,
    keepEditingRef,
    focusKeepEditing,
    handleKeepEditing,
    handleConfirmDiscard,
    allowNextNavigation,
    resetAllowLeave,
  };
}
