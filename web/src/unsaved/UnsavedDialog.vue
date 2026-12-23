<script setup lang="ts">
// The question before unsaved text is thrown away, for every page that uses useUnsavedGuard.
import { ref, watch } from "vue";
import AppDialog from "../components/AppDialog.vue";
import { useUnsavedStore } from "../stores/unsaved.ts";
import { IconDelete, IconEdit } from "../icons.ts";

const unsaved = useUnsavedStore();
const keep = ref<HTMLButtonElement | null>(null);

const shown = ref({ title: "", message: "" }); // stays while the dialog closes
watch(() => unsaved.question, (question) => { if (question) shown.value = question; }, { flush: "sync" });
</script>

<template>
  <AppDialog :open="unsaved.question !== null" :title="shown.title" @opened="keep?.focus()" @close="unsaved.answer(false)">
    <div class="dialog-content">
      <p>{{ shown.message }}</p>
      <div class="dialog-actions">
        <button ref="keep" type="button" class="btn btn-primary" @click="unsaved.answer(false)"><IconEdit />Keep editing</button>
        <button type="button" class="btn" @click="unsaved.answer(true)"><IconDelete />Discard</button>
      </div>
    </div>
  </AppDialog>
</template>
