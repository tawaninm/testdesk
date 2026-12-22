<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  id: string;
  label: string;
  error?: string;
  hint?: string;
}>();

const hintId = computed(() => `${props.id}-hint`);
const errorId = computed(() => `${props.id}-error`);
const invalid = computed(() => Boolean(props.error));

const describedBy = computed(() => {
  const ids: string[] = [];
  if (props.error) ids.push(errorId.value);
  if (props.hint) ids.push(hintId.value);
  return ids.length > 0 ? ids.join(" ") : undefined;
});
</script>

<template>
  <div class="form-field">
    <label class="form-field-label" :for="id">{{ label }}</label>
    <slot :input-id="id" :described-by="describedBy" :invalid="invalid" />
    <p v-if="hint" :id="hintId" class="form-field-hint">{{ hint }}</p>
    <p v-if="error" :id="errorId" class="form-field-error">{{ error }}</p>
  </div>
</template>

<style scoped>
.form-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.form-field-label {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--color-text);
}

.form-field-hint {
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
}

.form-field-error {
  font-size: var(--font-size-xs);
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
  overflow-wrap: anywhere;
}
</style>
