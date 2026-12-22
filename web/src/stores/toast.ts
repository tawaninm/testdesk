import { defineStore } from "pinia";
import { ref } from "vue";

export type ToastTone = "info" | "error";

export const useToastStore = defineStore("toast", () => {
  const message = ref("");
  const tone = ref<ToastTone>("info");
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clear(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    message.value = "";
  }

  function announce(nextMessage: string, nextTone: ToastTone = "info"): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    tone.value = nextTone;
    message.value = nextMessage;

    if (nextTone === "info") {
      timer = setTimeout(() => {
        message.value = "";
        timer = null;
      }, 6000);
    }
  }

  return {
    message,
    tone,
    announce,
    clear,
  };
});
