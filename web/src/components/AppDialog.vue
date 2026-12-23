<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, onUpdated, ref, useId, watch } from "vue";

const props = defineProps<{
  open: boolean;
  title: string;
}>();

const emit = defineEmits<{
  close: [];
  opened: [];
}>();

const dialogRef = ref<HTMLDialogElement | null>(null);
const titleId = useId();
let previousFocus: HTMLElement | null = null;
let lastFocus: HTMLElement | null = null;

function openModal(): void {
  const el = dialogRef.value;
  if (!el || el.open) return;
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  el.showModal();
  void nextTick(() => {
    emit("opened");
  });
}

function closeModal(): void {
  const el = dialogRef.value;
  if (el && el.open) {
    el.close();
  }
  const target = previousFocus;
  previousFocus = null;
  if (target && document.contains(target)) {
    target.focus();
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      openModal();
    } else {
      closeModal();
    }
  },
);

onMounted(() => {
  if (props.open) {
    openModal();
  }
});

function rememberFocus(event: FocusEvent): void {
  lastFocus = event.target instanceof HTMLElement ? event.target : null;
}

// The button that was pressed is disabled while it works and loses focus; when it failed, focus goes back to it
onUpdated(() => {
  if (props.open && document.activeElement === document.body) lastFocus?.focus();
});

onBeforeUnmount(() => {
  if (dialogRef.value?.open) {
    dialogRef.value.close();
  }
});

function handleCancel(): void {
  emit("close");
}

/** Chromium closes a dialog on a second Escape without asking; the page decides, so it opens again. */
function handleNativeClose(): void {
  if (props.open) dialogRef.value?.showModal();
}
</script>

<template>
  <dialog
    ref="dialogRef"
    class="app-dialog"
    :aria-labelledby="titleId"
    @focusin="rememberFocus"
    @cancel.prevent="handleCancel"
    @close="handleNativeClose"
  >
    <h2 :id="titleId" class="app-dialog-title plate wrap-anywhere">{{ title }}</h2>
    <div class="app-dialog-body">
      <slot />
    </div>
  </dialog>
</template>

<style scoped>
.app-dialog {
  width: calc(100% - var(--space-8));
  max-width: 520px;
  margin: auto;
  padding: 0;
  border: 2px solid var(--color-text);
  background-color: var(--color-surface);
  color: var(--color-text);
}

.app-dialog::backdrop {
  background-color: color-mix(in srgb, var(--color-text) 55%, transparent);
}

/* The black sign: a white hairline under the top edge, then the words */
.app-dialog-title {
  padding: var(--space-5) var(--space-6) var(--space-4);
  background: linear-gradient(var(--color-on-text) 0 0) 0 6px / 100% 2px no-repeat var(--color-text);
  font-size: 1.5rem;
}

.app-dialog-body {
  min-width: 0;
  padding: var(--space-5) var(--space-6) var(--space-6);
}

/* Shared by every dialog: message or fields, then the actions */
.app-dialog-body :deep(.dialog-content) {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.app-dialog-body :deep(.dialog-actions) {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-3);
  margin-top: var(--space-2);
}
</style>
