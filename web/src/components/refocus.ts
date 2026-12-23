import { nextTick } from "vue";

/** A button that is disabled while it works loses focus. This gives it back, unless focus went somewhere else since. */
export async function refocus(button: Element | null | undefined): Promise<void> {
  await nextTick();
  if (button instanceof HTMLElement && document.activeElement === document.body) button.focus();
}
