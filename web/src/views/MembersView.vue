<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { api, ApiError, formatRateLimitMessage, type Member } from "../api/client.ts";
import AppDialog from "../components/AppDialog.vue";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import { EMAIL_RE } from "../components/email.ts";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import { langOf } from "../components/lang.ts";
import PageHeader from "../components/PageHeader.vue";
import { refocus } from "../components/refocus.ts";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useProvidersStore } from "../stores/providers.ts";
import { useToastStore } from "../stores/toast.ts";
import ApiTokens from "../tokens/ApiTokens.vue";
import { IconCancel, IconDelete, IconRemoveMember, IconSignUp } from "../icons.ts";


const auth = useAuthStore();
const projectsStore = useProjectsStore();
const providers = useProvidersStore();
const toast = useToastStore();
const router = useRouter();

const members = ref<Member[]>([]);
const loading = ref(true);
const loadError = ref<string | null>(null);

const email = ref("");
const emailError = ref<string | undefined>(undefined);
const adding = ref(false);
const pageHeader = ref<InstanceType<typeof PageHeader> | null>(null);

let loadToken = 0;
let addInFlight = false;

const projectId = computed(() => projectsStore.currentProject?.id ?? "");
const isOwner = computed(() => projectsStore.currentProject?.myRole === "owner");

const columns = computed<DataTableColumn<Member>[]>(() => {
  const base: DataTableColumn<Member>[] = [
    { key: "displayName", label: "Name", value: (m) => m.displayName },
    { key: "email", label: "Email", value: (m) => m.email },
    { key: "role", label: "Role", narrow: true, value: (m) => m.role },
  ];
  if (isOwner.value) {
    base.push({ key: "actions", label: "", align: "right", narrow: true });
  }
  return base;
});

async function fetchMembers(): Promise<void> {
  const id = projectId.value;
  if (!id) return;
  const token = ++loadToken;
  loading.value = true;
  loadError.value = null;

  try {
    const list = await api.listMembers(id);
    if (token !== loadToken) return;
    members.value = list;
  } catch (err) {
    if (token !== loadToken) return;
    if (err instanceof ApiError && err.status === 401) return;
    loadError.value = "Could not load members. Please try again.";
  } finally {
    if (token === loadToken) {
      loading.value = false;
    }
  }
}

watch(projectId, () => {
  email.value = "";
  emailError.value = undefined;
  void fetchMembers();
}, { immediate: true });

async function handleAddMember(event: Event): Promise<void> {
  if (addInFlight || !projectId.value) return;
  const form = event.currentTarget;
  const { submitter } = event as SubmitEvent;
  emailError.value = undefined;

  const trimmed = email.value.trim();
  if (!trimmed) {
    emailError.value = "Email is required";
    return focusFirstInvalid(form);
  }
  if (trimmed.length > 254 || !EMAIL_RE.test(trimmed)) {
    emailError.value = "Enter a valid email address";
    return focusFirstInvalid(form);
  }

  addInFlight = true;
  adding.value = true;
  try {
    const added = await api.addMember(projectId.value, { email: trimmed });
    members.value = [...members.value, added];
    email.value = "";
    toast.announce(`Added ${added.displayName}`);
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 404) {
        emailError.value = "No account with this email. Ask them to sign up first.";
      } else if (err.status === 409 && err.code === "already_member") {
        emailError.value = "Already a member";
      } else if (err.status === 409 && err.code === "email_not_verified") {
        await providers.load();
        emailError.value = `This person has not verified their email yet. Ask them to log in with Google or GitHub${providers.mail ? ", or to open the link in our mail" : ""}.`;
      } else if (err.status === 403 && err.code === "own_email_not_verified") {
        emailError.value = "Verify your own email first. The projects page says how.";
      } else if (err.status === 429) {
        emailError.value = formatRateLimitMessage(err.retryAfter);
      } else if (err.status === 400 && err.fields.email) {
        emailError.value = err.fields.email;
      } else {
        toast.announce("Could not add member. Please try again.", "error");
      }
    } else {
      toast.announce("Could not add member. Please try again.", "error");
    }
  } finally {
    addInFlight = false;
    adding.value = false;
    void focusFirstInvalid(form);
    void refocus(submitter);
  }
}

const memberToRemove = ref<Member | null>(null); // stays while the dialog closes, so its words do not change
const removeDialogOpen = ref(false);
const removing = ref(false);
const removeError = ref("");
const removeCancelRef = ref<HTMLButtonElement | null>(null);
const removingMyself = computed(() => memberToRemove.value?.userId === auth.user?.id);

function openRemoveDialog(member: Member): void {
  memberToRemove.value = member;
  removeError.value = "";
  removeDialogOpen.value = true;
}

function closeRemoveDialog(): void {
  if (!removing.value) removeDialogOpen.value = false;
}

async function handleRemove(): Promise<void> {
  const member = memberToRemove.value;
  if (removing.value || !projectId.value || !member) return;

  removing.value = true;
  removeError.value = "";
  const currentId = projectId.value;
  try {
    await api.removeMember(currentId, member.userId).catch((err: unknown) => {
      if (!(err instanceof ApiError && err.status === 404)) throw err; // gone already
    });
    removeDialogOpen.value = false;
    if (member.userId === auth.user?.id) {
      projectsStore.removeProjectLocally(currentId);
      toast.announce("Removed from project");
      if (!left) await router.push({ name: "projects" });
      return;
    }
    members.value = members.value.filter((m) => m.userId !== member.userId);
    toast.announce(`Removed ${member.displayName}`);
    await nextTick();
    pageHeader.value?.focus(); // the button that had focus is gone with its row
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return;
    removeError.value = err instanceof ApiError && err.code === "last_owner"
      ? "Cannot remove the last owner of this project."
      : "Could not remove member. Please try again.";
  } finally {
    removing.value = false;
  }
}

let left = false;
onBeforeUnmount(() => {
  left = true;
});

const deleteDialogOpen = ref(false);
const deleting = ref(false);
const deleteError = ref("");
const deleteCancelRef = ref<HTMLButtonElement | null>(null);

function openDeleteDialog(): void {
  deleteError.value = "";
  deleteDialogOpen.value = true;
}

function closeDeleteDialog(): void {
  if (!deleting.value) deleteDialogOpen.value = false;
}

async function handleDeleteProject(): Promise<void> {
  const project = projectsStore.currentProject;
  if (deleting.value || !project) return;
  deleting.value = true;
  deleteError.value = "";
  try {
    try {
      await api.deleteProject(project.id);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err; // somebody else deleted it first
    }
    deleteDialogOpen.value = false;
    toast.announce(`Deleted project “${project.name}”`);
    if (!left) await router.push({ name: "projects" });
    projectsStore.removeProjectLocally(project.id);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return;
    deleteError.value = err instanceof ApiError && err.status === 403
      ? "Only an owner can delete this project."
      : "Could not delete project. Please try again.";
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <PageHeader ref="pageHeader" title="Members" />
  <div class="page-body members-page">
    <form
      v-if="isOwner"
      novalidate
      class="add-member-form"
      @submit.prevent="handleAddMember"
    >
      <div class="add-member-field">
        <FormField id="member-email" label="Email" :error="emailError">
          <template #default="{ inputId, describedBy, invalid }">
            <input
              :id="inputId"
              v-model="email"
              type="email"
              autocomplete="email"
              class="input"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @input="emailError = undefined"
            />
          </template>
        </FormField>
      </div>
      <div class="add-member-action">
        <button type="submit" class="btn btn-primary" :disabled="adding">
          <IconSignUp />{{ adding ? "Adding" : "Add member" }}
        </button>
      </div>
    </form>

    <AsyncState
      :loading="loading"
      :error="loadError"
      :empty="members.length === 0"
      empty-title="No members"
      @retry="fetchMembers"
    >
      <DataTable
        :columns="columns"
        :rows="members"
        :row-key="(m) => m.userId"
        caption="Project members"
      >
        <template #header-actions><span class="sr-only">Actions</span></template>
        <template #cell-displayName="{ row }"><b>{{ row.displayName }}</b></template>
        <template #cell-actions="{ row }">
          <button
            v-if="isOwner"
            type="button"
            class="btn btn-sm"
            @click="openRemoveDialog(row)"
          >
            <IconRemoveMember />Remove <span class="sr-only">{{ row.displayName }}</span>
          </button>
        </template>
      </DataTable>
    </AsyncState>

    <ApiTokens v-if="isOwner" :key="projectId" :project-id="projectId" />

    <section v-if="isOwner" class="delete-project" aria-labelledby="delete-project-heading">
      <h2 id="delete-project-heading" class="stop-line" data-stop>Delete this project</h2>
      <p class="muted">Its test cases, runs and bugs go with it, for every member.</p>
      <button type="button" class="btn" @click="openDeleteDialog"><IconDelete />Delete project</button>
    </section>

    <AppDialog
      v-if="isOwner"
      :open="removeDialogOpen"
      title="Remove member?"
      @opened="removeCancelRef?.focus()"
      @close="closeRemoveDialog"
    >
      <div class="dialog-content">
        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="removeError" class="alert plate">{{ removeError }}</p>
        </div>
        <p v-if="removingMyself" class="wrap-anywhere">
          Remove yourself from “<span :lang="langOf(projectsStore.currentProject?.name)">{{ projectsStore.currentProject?.name }}</span>”?
          You cannot open it again until an owner adds you.
        </p>
        <p v-else class="wrap-anywhere">
          Remove <b :lang="langOf(memberToRemove?.displayName)">{{ memberToRemove?.displayName }}</b> ({{ memberToRemove?.email }}) from
          “<span :lang="langOf(projectsStore.currentProject?.name)">{{ projectsStore.currentProject?.name }}</span>”?
          Their results and bugs stay in the project.
        </p>
        <div class="dialog-actions">
          <button ref="removeCancelRef" type="button" class="btn" :disabled="removing" @click="closeRemoveDialog"><IconCancel />Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="removing" @click="handleRemove">
            <IconRemoveMember />{{ removing ? "Removing" : "Remove" }}
          </button>
        </div>
      </div>
    </AppDialog>

    <AppDialog
      v-if="isOwner"
      :open="deleteDialogOpen"
      title="Delete project?"
      @opened="deleteCancelRef?.focus()"
      @close="closeDeleteDialog"
    >
      <div class="dialog-content">
        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="deleteError" class="alert plate">{{ deleteError }}</p>
        </div>
        <p class="wrap-anywhere">
          Delete “<span :lang="langOf(projectsStore.currentProject?.name)">{{ projectsStore.currentProject?.name }}</span>”
          with all its test cases, runs and bugs, for every member? This cannot be undone.
        </p>
        <div class="dialog-actions">
          <button ref="deleteCancelRef" type="button" class="btn" :disabled="deleting" @click="closeDeleteDialog"><IconCancel />Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="deleting" @click="handleDeleteProject">
            <IconDelete />{{ deleting ? "Deleting" : "Delete project" }}
          </button>
        </div>
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.members-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.add-member-form {
  display: grid;
  gap: var(--space-3);
}

.add-member-action .btn {
  width: 100%;
}

.delete-project {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
  margin-top: var(--space-6);
}

.delete-project h2 {
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
}

.delete-project .btn {
  margin-top: var(--space-2);
}

b {
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
}

@media (min-width: 768px) {
  .add-member-form {
    grid-template-columns: minmax(0, 440px) auto;
    justify-content: start;
  }

  .add-member-action {
    padding-top: calc(1lh + var(--space-1)); /* level with the input, below its label */
  }
}
</style>
