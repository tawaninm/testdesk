<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { api, ApiError, type Member } from "../api/client.ts";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import PageHeader from "../components/PageHeader.vue";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore } from "../stores/toast.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const auth = useAuthStore();
const projectsStore = useProjectsStore();
const toast = useToastStore();
const router = useRouter();

const members = ref<Member[]>([]);
const loading = ref(true);
const loadError = ref<string | null>(null);

const email = ref("");
const emailError = ref<string | undefined>(undefined);
const adding = ref(false);
const pageHeader = ref<InstanceType<typeof PageHeader> | null>(null);
const removingId = ref<string | null>(null);

let loadToken = 0;
let addInFlight = false;
let removeInFlight = false;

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
        emailError.value = "No account with this email";
      } else if (err.status === 409 && err.code === "already_member") {
        emailError.value = "Already a member";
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
  }
}

async function handleRemove(member: Member): Promise<void> {
  if (removeInFlight || !projectId.value) return;

  removeInFlight = true;
  removingId.value = member.userId;
  const currentId = projectId.value;
  try {
    await api.removeMember(currentId, member.userId);
    if (member.userId === auth.user?.id) {
      projectsStore.removeProjectLocally(currentId);
      toast.announce("Removed from project");
      await router.push({ name: "projects" });
      return;
    }
    members.value = members.value.filter((m) => m.userId !== member.userId);
    toast.announce(`Removed ${member.displayName}`);
    pageHeader.value?.focus(); // the button that had focus is gone with its row
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 409 && err.code === "last_owner") {
        toast.announce("Cannot remove the last owner of this project", "error");
      } else {
        toast.announce("Could not remove member. Please try again.", "error");
      }
    } else {
      toast.announce("Could not remove member. Please try again.", "error");
    }
  } finally {
    removeInFlight = false;
    removingId.value = null;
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
          {{ adding ? "Adding" : "Add member" }}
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
            :disabled="removingId === row.userId"
            @click="handleRemove(row)"
          >
            Remove <span class="sr-only">{{ row.displayName }}</span>
          </button>
        </template>
      </DataTable>
    </AsyncState>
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
