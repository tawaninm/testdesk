<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  id: string;
  label: string;
  error?: string;
  hint?: string;
  /** Marks a field that can stay empty; the others are required. */
  optional?: boolean;
  /** The label is a stop on the line of the page. */
  stop?: boolean;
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
    <label class="form-field-label" :class="{ 'stop-line': stop }" :data-stop="stop || undefined" :for="id">{{ label }}<span v-if="optional" class="form-field-optional">{{ " " }}(optional)</span></label>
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
  font-weight: var(--font-weight-bold);
}

.form-field-optional {
  font-weight: var(--font-weight-medium);
  color: var(--color-text-muted);
}

.form-field-hint {
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
}

.form-field-error {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  overflow-wrap: anywhere;
}
</style>
