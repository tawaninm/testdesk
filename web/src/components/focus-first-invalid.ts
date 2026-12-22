import { nextTick } from "vue";

/** After a failed submit, puts the cursor in the first field with an error, so its message is read out. */
export async function focusFirstInvalid(form: EventTarget | null): Promise<void> {
  await nextTick();
  if (form instanceof HTMLElement) form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}
