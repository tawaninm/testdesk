import { defineStore } from "pinia";
import { ref } from "vue";

interface UnsavedWork {
  isDirty: () => boolean;
  title: string;
  message: string;
  discard: () => void;
}

/** The page on screen that may hold unsaved text, and the one question about it. Pages use it through useUnsavedGuard. */
export const useUnsavedStore = defineStore("unsaved", () => {
  let work: UnsavedWork | null = null;
  let resolve: ((discard: boolean) => void) | null = null;
  const question = ref<{ title: string; message: string } | null>(null);

  function register(page: UnsavedWork): () => void {
    work = page;
    return () => {
      if (work !== page) return; // the next page is there already
      work = null;
      answer(false);
    };
  }

  const hasUnsaved = (): boolean => work?.isDirty() ?? false;

  function answer(discard: boolean): void {
    question.value = null;
    resolve?.(discard);
    resolve = null;
  }

  /** True when there is nothing to lose, or after "Discard". */
  async function confirmLeave(): Promise<boolean> {
    const page = work;
    if (!page?.isDirty()) return true;
    answer(false); // an older question gives way to this one
    question.value = { title: page.title, message: page.message };
    const discard = await new Promise<boolean>((done) => { resolve = done; });
    if (discard) page.discard();
    return discard;
  }

  return { question, register, hasUnsaved, answer, confirmLeave };
});
