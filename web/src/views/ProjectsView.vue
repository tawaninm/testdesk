<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { ApiError, type ProjectSummary } from "../api/client.ts";
import AppDialog from "../components/AppDialog.vue";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import { langOf } from "../components/lang.ts";
import PageHeader from "../components/PageHeader.vue";
import UnverifiedNotice from "../login/UnverifiedNotice.vue";
import { projectLine } from "../line/project-line.ts";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore } from "../stores/toast.ts";
import { useTourStore } from "../stores/tour.ts";
import { IconAdd, IconCancel } from "../icons.ts";

const auth = useAuthStore();
const projectsStore = useProjectsStore();
const toast = useToastStore();
const tour = useTourStore();

const columns: DataTableColumn<ProjectSummary>[] = [
  { key: "name", label: "Name" },
  { key: "role", label: "My role", narrow: true, value: (p) => p.myRole },
  { key: "openBugs", label: "Bugs not fixed yet", align: "right", narrow: true, value: (p) => String(p.openBugs) },
  { key: "lastRun", label: "Last run", align: "right", narrow: true },
];

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function formatDate(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

let left = false;
onMounted(async () => {
  await projectsStore.fetchProjects();
  await nextTick();
  if (!left && projectsStore.listLoaded && !projectsStore.listError) tour.offer("projects");
});
onBeforeUnmount(() => {
  left = true;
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
    toast.announce(`Created project “${trimmedName}”`);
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
      <button type="button" class="btn btn-primary" @click="openDialog"><IconAdd />New project</button>
    </template>
  </PageHeader>
  <div class="page-body">
    <UnverifiedNotice v-if="auth.user && !auth.user.emailVerified" :email="auth.user.email" />
    <AsyncState
      :loading="projectsStore.listLoading && !projectsStore.listLoaded"
      :error="projectsStore.listError"
      :empty="projectsStore.projects.length === 0"
      empty-title="No projects yet"
      empty-description="Create a project to write test cases, run them and log bugs."
      @retry="projectsStore.fetchProjects()"
    >
      <DataTable
        :columns="columns"
        :rows="projectsStore.projects"
        :row-key="(p) => p.id"
        caption="My projects"
        own-stops
      >
        <template #cell-name="{ row }">
          <span class="station" data-line :style="{ '--line': projectLine(row.id) }" />
          <RouterLink :to="`/projects/${encodeURIComponent(row.id)}`" class="project-link" :lang="langOf(row.name)">{{ row.name }}</RouterLink>
        </template>

        <template #cell-lastRun="{ row }">
          <time v-if="row.lastRunAt" :datetime="row.lastRunAt">{{ formatDate(row.lastRunAt) }}</time>
          <span v-else class="muted">No runs yet</span>
        </template>
      </DataTable>
    </AsyncState>

    <AppDialog :open="dialogOpen" title="New project" @opened="focusNameInput" @close="closeDialog">
      <form novalidate class="dialog-content" @submit.prevent="handleCreate">
        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="dialogAlert" class="alert plate">{{ dialogAlert }}</p>
        </div>

        <FormField id="new-project-name" label="Name" :error="nameError">
          <template #default="{ inputId, describedBy, invalid }">
            <input
              :id="inputId"
              ref="nameInputRef"
              v-model="projectName"
              :lang="langOf(projectName)"
              type="text"
              class="input"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @input="nameError = undefined"
            />
          </template>
        </FormField>

        <FormField id="new-project-description" label="Description" optional :error="descriptionError">
          <template #default="{ inputId, describedBy, invalid }">
            <textarea
              :id="inputId"
              v-model="projectDescription"
              :lang="langOf(projectDescription)"
              rows="3"
              class="textarea"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @input="descriptionError = undefined"
            />
          </template>
        </FormField>

        <div class="dialog-actions">
          <button type="button" class="btn" :disabled="creating" @click="closeDialog"><IconCancel />Cancel</button>
          <button type="submit" class="btn btn-primary" :disabled="creating">
            <IconAdd />{{ creating ? "Creating" : "Create" }}
          </button>
        </div>
      </form>
    </AppDialog>
  </div>
</template>

<style scoped>
/* Every project is its own line, coming in from the edge of the page to its stop */
.station {
  position: absolute;
  top: 50%;
  left: 0;
  width: var(--spine);
  height: var(--line-width);
  background-color: var(--line);
  transform: translateY(-50%);
}

.station::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 100%;
  width: calc(var(--line-width) + 14px);
  aspect-ratio: 1;
  border: 6px solid var(--color-text);
  border-radius: 50%;
  background-color: var(--color-surface);
  transform: translate(-50%, -50%);
  transition: transform var(--motion-fast) var(--motion-ease);
}

:deep(tbody tr) {
  min-height: 84px;
}

:deep(tbody tr:hover) .station::after {
  transform: translate(-50%, -50%) scale(1.15);
}

.project-link {
  font-size: 1.5rem;
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-snug);
  letter-spacing: var(--font-tracking-tight);
  text-decoration: none;
}

.project-link:hover {
  text-decoration: underline;
}
</style>
