import { createRouter, createWebHistory } from "vue-router";
import AppShell from "../layouts/AppShell.vue";
import ProjectShell from "../layouts/ProjectShell.vue";
import { useAuthStore } from "../stores/auth.ts";
import { useToastStore } from "../stores/toast.ts";
import LoginView from "../views/LoginView.vue";
import BugDetailView from "../views/BugDetailView.vue";
import BugsView from "../views/BugsView.vue";
import CaseEditorView from "../views/CaseEditorView.vue";
import CasesView from "../views/CasesView.vue";
import DashboardView from "../views/DashboardView.vue";
import MembersView from "../views/MembersView.vue";
import NewBugView from "../views/NewBugView.vue";
import NewRunView from "../views/NewRunView.vue";
import NotFoundView from "../views/NotFoundView.vue";
import ProjectsView from "../views/ProjectsView.vue";
import RunDetailView from "../views/RunDetailView.vue";
import RunsView from "../views/RunsView.vue";
import { oauthMessage } from "../login/oauth-message.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useProvidersStore } from "../stores/providers.ts";
import { useVerificationStore } from "../stores/verification.ts";
import { afterLogin, loginFor } from "./return-path.ts";

declare module "vue-router" {
  interface RouteMeta {
    requiresAuth?: boolean;
    publicOnly?: boolean;
    title?: string;
    heading?: string;
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: "/",
      redirect: "/projects",
    },
    {
      path: "/login",
      name: "login",
      component: LoginView,
      meta: { publicOnly: true, title: "Log in" },
    },
    {
      path: "/docs",
      name: "docs",
      component: () => import("../views/DocsView.vue"),
      props: { page: "guide" },
      meta: { title: "Docs" },
    },
    {
      path: "/docs/ai",
      name: "docs-ai",
      component: () => import("../views/DocsView.vue"),
      props: { page: "ai" },
      meta: { title: "Connect an AI assistant" },
    },
    {
      path: "/verify-email",
      name: "verify-email",
      component: () => import("../views/VerifyEmailView.vue"),
      meta: { title: "Verify your email" },
    },
    {
      path: "/",
      component: AppShell,
      meta: { requiresAuth: true },
      children: [
        {
          path: "projects",
          name: "projects",
          component: ProjectsView,
          meta: { title: "Projects" },
        },
        {
          path: "projects/:projectId",
          component: ProjectShell,
          children: [
            {
              path: "",
              name: "project-dashboard",
              component: DashboardView,
              meta: { title: "Dashboard", heading: "Dashboard" },
            },
            {
              path: "cases",
              name: "project-cases",
              component: CasesView,
              meta: { title: "Test cases", heading: "Test cases" },
            },
            {
              path: "cases/new",
              name: "project-case-new",
              component: CaseEditorView,
              meta: { title: "New test case", heading: "Test cases" },
            },
            {
              path: "cases/:caseId",
              name: "project-case-detail",
              component: CaseEditorView,
              meta: { title: "Test case", heading: "Test cases" },
            },
            {
              path: "runs",
              name: "project-runs",
              component: RunsView,
              meta: { title: "Runs", heading: "Runs" },
            },
            {
              path: "runs/new",
              name: "project-run-new",
              component: NewRunView,
              meta: { title: "New run", heading: "Runs" },
            },
            {
              path: "runs/:runId",
              name: "project-run-detail",
              component: RunDetailView,
              meta: { title: "Run", heading: "Runs" },
            },
            {
              path: "bugs",
              name: "project-bugs",
              component: BugsView,
              meta: { title: "Bugs", heading: "Bugs" },
            },
            {
              path: "bugs/new",
              name: "project-bug-new",
              component: NewBugView,
              meta: { title: "New bug", heading: "Bugs" },
            },
            {
              path: "bugs/:bugId",
              name: "project-bug-detail",
              component: BugDetailView,
              meta: { title: "Bug", heading: "Bugs" },
            },
            {
              path: "members",
              name: "project-members",
              component: MembersView,
              meta: { title: "Members" },
            },
          ],
        },
        {
          path: ":pathMatch(.*)*",
          name: "not-found",
          component: NotFoundView,
          meta: { title: "Page not found" },
        },
      ],
    },
  ],
});

router.beforeEach(async (to, from) => {
  // The page with the unsaved text agreed to go
  if (useAuthStore().sessionEnded && to.path !== from.path) {
    useAuthStore().forget();
    useProjectsStore().reset();
  }
  if (to.name === "docs" || to.name === "docs-ai") return true; // readable without an account, and while the API is asleep
  if (to.name === "verify-email") return useVerificationStore().take(to) ?? true; // asks who is logged in itself
  if (to.name === "login") void useProvidersStore().load(); // together with the question below, so the form does not move
  const auth = useAuthStore();
  await auth.init();
  if (auth.unreachable) return false; // App.vue says so; the address stays for Retry

  const requiresAuth = to.matched.some((record) => record.meta.requiresAuth);
  const publicOnly = to.matched.some((record) => record.meta.publicOnly);

  if (requiresAuth && !auth.user) {
    return loginFor(to);
  }
  if (publicOnly && auth.user) {
    if (to.query.oauth !== undefined) useToastStore().announce(oauthMessage(to.query.oauth));
    return afterLogin(router, to.query.next);
  }
  return true;
});

router.afterEach((to) => {
  const title = to.meta.title;
  document.title = title ? `${title} | testdesk` : "testdesk";

  const toast = useToastStore();
  if (toast.tone === "error") {
    toast.clear();
  }
});
