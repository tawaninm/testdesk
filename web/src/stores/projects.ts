import { defineStore } from "pinia";
import { ref } from "vue";
import {
  api,
  ApiError,
  type Project,
  type ProjectInput,
  type ProjectSummary,
} from "../api/client.ts";

export type ProjectLoadStatus = "idle" | "loading" | "ready" | "not_found" | "error";

export const useProjectsStore = defineStore("projects", () => {
  const projects = ref<ProjectSummary[]>([]);
  const listLoaded = ref(false);
  const listLoading = ref(false);
  const listError = ref<string | null>(null);

  const currentProject = ref<Project | null>(null);
  const currentProjectStatus = ref<ProjectLoadStatus>("idle");
  const currentProjectError = ref<string | null>(null);

  let loadToken = 0;
  let listToken = 0;

  async function fetchProjects(): Promise<void> {
    const token = ++listToken;
    listLoading.value = true;
    listError.value = null;
    try {
      const list = await api.listProjects();
      if (token !== listToken) return;
      projects.value = list;
      listLoaded.value = true;
    } catch (err) {
      if (token !== listToken) return;
      if (err instanceof ApiError && err.status === 401) {
        return;
      }
      listError.value = "Could not load projects. Please try again.";
    } finally {
      if (token === listToken) listLoading.value = false;
    }
  }

  async function ensureListLoaded(): Promise<void> {
    if (listLoaded.value || listLoading.value) return;
    await fetchProjects();
  }

  async function createProject(input: ProjectInput): Promise<Project> {
    const created = await api.createProject(input);
    const summary: ProjectSummary = {
      ...created,
      openBugs: 0,
      lastRunAt: null,
    };
    projects.value = [summary, ...projects.value.filter((p) => p.id !== created.id)];
    listLoaded.value = true;
    return created;
  }

  async function loadProject(projectId: string): Promise<void> {
    const token = ++loadToken;
    currentProjectStatus.value = "loading";
    currentProjectError.value = null;
    if (currentProject.value?.id !== projectId) {
      currentProject.value = null;
    }

    try {
      const project = await api.getProject(projectId);
      if (token !== loadToken) return;
      currentProject.value = project;
      currentProjectStatus.value = "ready";
    } catch (err) {
      if (token !== loadToken) return;
      if (err instanceof ApiError && err.status === 401) {
        return;
      }
      if (err instanceof ApiError && err.status === 404) {
        currentProject.value = null;
        currentProjectStatus.value = "not_found";
        return;
      }
      currentProject.value = null;
      currentProjectStatus.value = "error";
      currentProjectError.value = "Could not load project. Please try again.";
    }
  }

  function clearCurrentProject(): void {
    loadToken += 1;
    currentProject.value = null;
    currentProjectStatus.value = "idle";
    currentProjectError.value = null;
  }

  function removeProjectLocally(projectId: string): void {
    projects.value = projects.value.filter((p) => p.id !== projectId);
    if (currentProject.value?.id === projectId) {
      clearCurrentProject();
    }
  }

  function reset(): void {
    loadToken += 1;
    listToken += 1; // a list that is still on its way belongs to the last user
    projects.value = [];
    listLoaded.value = false;
    listLoading.value = false;
    listError.value = null;
    currentProject.value = null;
    currentProjectStatus.value = "idle";
    currentProjectError.value = null;
  }

  return {
    projects,
    listLoaded,
    listLoading,
    listError,
    currentProject,
    currentProjectStatus,
    currentProjectError,
    fetchProjects,
    ensureListLoaded,
    createProject,
    loadProject,
    clearCurrentProject,
    removeProjectLocally,
    reset,
  };
});
