<script setup lang="ts">
import { onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { ApiError, type ProjectSummary } from "../api/client.ts";
import AppDialog from "../components/AppDialog.vue";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore } from "../stores/toast.ts";

const projectsStore = useProjectsStore();
const toast = useToastStore();

const columns: DataTableColumn<ProjectSummary>[] = [
  { key: "name", label: "Name" },
  { key: "role", label: "My role", value: (p) => p.myRole },
  { key: "openBugs", label: "Open bugs", align: "right", value: (p) => String(p.openBugs) },
  { key: "lastRun", label: "Last run" },
];

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function formatDate(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

onMounted(() => {
  void projectsStore.fetchProjects();
});

const dialogOpen = ref(false);
const nameInputRef = ref<HTMLInputElement | null>(null);
const projectName = ref("");
const projectDescription = ref("");
const nameError = ref<string | undefined>(undefined);
const descriptionError = ref<string | undefined>(undefined);
const dialogAlert = ref("");
const creating = ref(false);
let createInFlight = false;

function openDialog(): void {
  projectName.value = "";
  projectDescription.value = "";
  nameError.value = undefined;
  descriptionError.value = undefined;
  dialogAlert.value = "";
  dialogOpen.value = true;
}

function closeDialog(): void {
  if (creating.value) return;
  dialogOpen.value = false;
}

function focusNameInput(): void {
  nameInputRef.value?.focus();
}

async function handleCreate(event: Event): Promise<void> {
  if (createInFlight) return;
  const form = event.currentTarget;
  dialogAlert.value = "";
  nameError.value = undefined;
  descriptionError.value = undefined;

  const trimmedName = projectName.value.trim();
  const trimmedDesc = projectDescription.value.trim();

  if (!trimmedName) {
    nameError.value = "Project name is required";
  } else if (trimmedName.length > 120) {
    nameError.value = "Project name must be at most 120 characters";
  }

  if (trimmedDesc.length > 1000) {
    descriptionError.value = "Description must be at most 1000 characters";
  }

  if (nameError.value || descriptionError.value) return focusFirstInvalid(form);

  createInFlight = true;
  creating.value = true;
  try {
    await projectsStore.createProject({
      name: trimmedName,
      ...(trimmedDesc ? { description: trimmedDesc } : {}),
    });
    dialogOpen.value = false;
    toast.announce(`Created project "${trimmedName}"`);
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 400 && Object.keys(err.fields).length > 0) {
        nameError.value = err.fields.name;
        descriptionError.value = err.fields.description;
        void focusFirstInvalid(form);
      } else {
        dialogAlert.value = "Could not create project. Please try again.";
      }
    } else {
      dialogAlert.value = "Could not create project. Please try again.";
    }
  } finally {
    createInFlight = false;
    creating.value = false;
  }
}
</script>

<template>
  <PageHeader title="Projects">
    <template #actions>
      <button type="button" class="btn btn-primary" @click="openDialog">New project</button>
    </template>
  </PageHeader>
  <div class="page-body">
    <AsyncState
      :loading="projectsStore.listLoading && !projectsStore.listLoaded"
      :error="projectsStore.listError"
      :empty="projectsStore.projects.length === 0"
      empty-title="No projects yet"
      empty-description="Create a project to write test cases, run test cycles and log bugs."
      @retry="projectsStore.fetchProjects()"
    >
      <DataTable
        :columns="columns"
        :rows="projectsStore.projects"
        :row-key="(p) => p.id"
        caption="My projects"
      >
        <template #cell-name="{ row }">
          <RouterLink :to="`/projects/${encodeURIComponent(row.id)}`" class="project-link wrap-anywhere">
            {{ row.name }}
          </RouterLink>
        </template>

        <template #cell-lastRun="{ row }">
          <time v-if="row.lastRunAt" :datetime="row.lastRunAt">{{ formatDate(row.lastRunAt) }}</time>
          <span v-else class="muted">No runs yet</span>
        </template>
      </DataTable>
    </AsyncState>

    <AppDialog :open="dialogOpen" title="New project" @opened="focusNameInput" @close="closeDialog">
      <form novalidate class="dialog-form" @submit.prevent="handleCreate">
        <div class="dialog-alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="dialogAlert" class="dialog-alert">{{ dialogAlert }}</p>
        </div>

        <FormField id="new-project-name" label="Name" :error="nameError">
          <template #default="{ inputId, describedBy, invalid }">
            <input
              :id="inputId"
              ref="nameInputRef"
              v-model="projectName"
              type="text"
              class="input"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @input="nameError = undefined"
            />
          </template>
        </FormField>

        <FormField id="new-project-description" label="Description" :error="descriptionError">
          <template #default="{ inputId, describedBy, invalid }">
            <textarea
              :id="inputId"
              v-model="projectDescription"
              rows="3"
              class="textarea"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @input="descriptionError = undefined"
            />
          </template>
        </FormField>

        <div class="dialog-actions">
          <button type="button" class="btn" :disabled="creating" @click="closeDialog">Cancel</button>
          <button type="submit" class="btn btn-primary" :disabled="creating">
            {{ creating ? "Creating" : "Create" }}
          </button>
        </div>
      </form>
    </AppDialog>
  </div>
</template>

<style scoped>
.project-link {
  display: block;
  width: fit-content;
  padding: calc(var(--space-1) / 2) 0;
  font-weight: var(--font-weight-medium);
}

.dialog-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

/* Always in the page so messages are announced; takes no room while empty */
.dialog-alert-region:not(:has(p)) {
  margin-bottom: calc(-1 * var(--space-4));
}

.dialog-alert {
  padding: var(--space-3);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface-muted);
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
}

.dialog-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
</style>
