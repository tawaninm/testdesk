<script setup lang="ts">
import type { Severity } from "../api/client.ts";
import FormField from "../components/FormField.vue";
import { langOf } from "../components/lang.ts";
import {
  BUG_SEVERITIES,
  type BugFieldErrors,
  type BugFieldName,
  type BugFormValues,
} from "./bugs.ts";

const props = defineProps<{
  modelValue: BugFormValues;
  errors: BugFieldErrors;
  idPrefix: string;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: BugFormValues];
  touch: [field: BugFieldName];
}>();

function updateField<K extends BugFieldName>(field: K, value: BugFormValues[K]): void {
  emit("update:modelValue", { ...props.modelValue, [field]: value });
  emit("touch", field);
}
</script>

<template>
  <FormField
    :id="`${idPrefix}-title`"
    label="Title"
    stop
    :error="errors.title"
  >
    <template #default="{ inputId, describedBy, invalid }">
      <input
        :id="inputId"
        :value="modelValue.title"
        :lang="langOf(modelValue.title)"
        type="text"
        class="input"
        :aria-invalid="invalid ? 'true' : undefined"
        :aria-describedby="describedBy"
        @input="updateField('title', ($event.target as HTMLInputElement).value)"
      />
    </template>
  </FormField>

  <FormField
    :id="`${idPrefix}-steps`"
    label="Steps to reproduce"
    stop
    :error="errors.stepsToReproduce"
  >
    <template #default="{ inputId, describedBy, invalid }">
      <textarea
        :id="inputId"
        :value="modelValue.stepsToReproduce"
        :lang="langOf(modelValue.stepsToReproduce)"
        rows="4"
        class="textarea"
        :aria-invalid="invalid ? 'true' : undefined"
        :aria-describedby="describedBy"
        @input="updateField('stepsToReproduce', ($event.target as HTMLTextAreaElement).value)"
      />
    </template>
  </FormField>

  <FormField
    :id="`${idPrefix}-expected`"
    label="Expected"
    stop
    :error="errors.expected"
  >
    <template #default="{ inputId, describedBy, invalid }">
      <textarea
        :id="inputId"
        :value="modelValue.expected"
        :lang="langOf(modelValue.expected)"
        rows="3"
        class="textarea"
        :aria-invalid="invalid ? 'true' : undefined"
        :aria-describedby="describedBy"
        @input="updateField('expected', ($event.target as HTMLTextAreaElement).value)"
      />
    </template>
  </FormField>

  <FormField
    :id="`${idPrefix}-actual`"
    label="Actual"
    stop
    :error="errors.actual"
  >
    <template #default="{ inputId, describedBy, invalid }">
      <textarea
        :id="inputId"
        :value="modelValue.actual"
        :lang="langOf(modelValue.actual)"
        rows="3"
        class="textarea"
        :aria-invalid="invalid ? 'true' : undefined"
        :aria-describedby="describedBy"
        @input="updateField('actual', ($event.target as HTMLTextAreaElement).value)"
      />
    </template>
  </FormField>

  <div class="severity-field">
    <FormField
      :id="`${idPrefix}-severity`"
      label="Severity"
      stop
      :error="errors.severity"
    >
      <template #default="{ inputId, describedBy, invalid }">
        <select
          :id="inputId"
          :value="modelValue.severity"
          class="select"
          :aria-invalid="invalid ? 'true' : undefined"
          :aria-describedby="describedBy"
          @change="updateField('severity', ($event.target as HTMLSelectElement).value as Severity)"
        >
          <option v-for="level in BUG_SEVERITIES" :key="level" :value="level">
            {{ level }}
          </option>
        </select>
      </template>
    </FormField>
  </div>
</template>

<style scoped>
.severity-field {
  max-width: 260px;
}
</style>
