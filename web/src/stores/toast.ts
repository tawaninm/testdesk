import { defineStore } from "pinia";
import { ref, shallowRef } from "vue";

export type ToastTone = "info" | "error";

export interface ToastAction {
  label: string;
  run: () => void;
}

export const useToastStore = defineStore("toast", () => {
  const message = ref("");
  const tone = ref<ToastTone>("info");
  const action = shallowRef<ToastAction | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clear(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    message.value = "";
    action.value = null;
  }

  function announce(nextMessage: string, nextTone: ToastTone = "info", nextAction: ToastAction | null = null): void {
    clear();
    tone.value = nextTone;
    message.value = nextMessage;
    action.value = nextAction;

    if (nextTone === "info") {
      timer = setTimeout(clear, nextAction ? 12_000 : 6_000); // time to reach the button
    }
  }

  return {
    message,
    tone,
    action,
    announce,
    clear,
  };
});
