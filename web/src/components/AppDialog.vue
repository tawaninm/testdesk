<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";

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

onBeforeUnmount(() => {
  if (dialogRef.value?.open) {
    dialogRef.value.close();
  }
});

function handleCancel(): void {
  emit("close");
}

function handleBackdropClick(event: MouseEvent): void {
  if (event.target === dialogRef.value) {
    emit("close");
  }
}
</script>

<template>
  <dialog
    ref="dialogRef"
    class="app-dialog"
    :aria-labelledby="titleId"
    @cancel.prevent="handleCancel"
    @click="handleBackdropClick"
  >
    <div class="app-dialog-panel">
      <div class="app-dialog-header">
        <h2 :id="titleId" class="app-dialog-title">{{ title }}</h2>
      </div>
      <div class="app-dialog-body">
        <slot />
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.app-dialog {
  width: calc(100% - var(--space-8));
  max-width: calc(var(--space-10) * 12);
  margin: auto;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  color: var(--color-text);
}

.app-dialog::backdrop {
  background-color: color-mix(in srgb, var(--color-text) 45%, transparent);
}

.app-dialog-panel {
  padding: var(--space-6);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.app-dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.app-dialog-title {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
}

.app-dialog-body {
  min-width: 0;
}
</style>
