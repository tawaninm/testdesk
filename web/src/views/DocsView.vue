<script setup lang="ts">
// The docs, for everybody: no login, and nothing here asks the API.
import { onMounted } from "vue";
import { RouterLink, useRoute } from "vue-router";
import pages from "virtual:guide";
import CodeBlock from "../components/CodeBlock.vue";
import PageHeader from "../components/PageHeader.vue";
import { useToastStore } from "../stores/toast.ts";
import { IconCopy, IconFile, IconForward } from "../icons.ts";

const { page } = defineProps<{ page: keyof typeof pages }>();
const guide = pages[page]; // the links between the two pages load the page anew, so it never changes

const toast = useToastStore();
const route = useRoute();

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(guide.markdown);
    toast.announce("Copied. Paste it into your AI assistant.");
  } catch {
    toast.announce("Could not copy. Open the Markdown file and copy it there.", "error");
  }
}

// The page is loaded after the browser looked for the heading in the address
onMounted(() => document.getElementById(route.hash.slice(1))?.scrollIntoView());
</script>

<template>
  <div class="docs">
    <header class="docs-header">
      <RouterLink to="/projects" class="wordmark">testdesk</RouterLink>
      <RouterLink to="/projects" class="btn btn-sm"><IconForward />Open the app</RouterLink>
    </header>
    <main class="docs-main">
      <PageHeader :title="guide.title">
        <template #actions>
          <a :href="guide.file" class="btn"><IconFile />Open Markdown</a>
          <button type="button" class="btn btn-primary" @click="copy"><IconCopy />Copy as Markdown</button>
        </template>
      </PageHeader>
      <div class="docs-columns">
        <nav aria-label="Docs">
          <ul class="docs-pages">
            <li><a href="/docs" :aria-current="page === 'guide' ? 'page' : undefined">Guide</a></li>
            <li><a href="/docs/ai" :aria-current="page === 'ai' ? 'page' : undefined">{{ pages.ai.title }}</a></li>
          </ul>
          <ul>
            <li v-for="heading in guide.headings" :key="heading.id">
              <a :href="`#${heading.id}`">{{ heading.text }}</a>
            </li>
          </ul>
        </nav>
        <article>
          <template v-for="(part, index) in guide.parts" :key="index">
            <CodeBlock v-if="'code' in part" :code="part.code" :label="part.label" />
            <!-- eslint-disable-next-line vue/no-v-html -- docs/*.md from this repository, rendered at build time; no user text -->
            <div v-else v-html="part.html" />
          </template>
        </article>
      </div>
    </main>
  </div>
</template>

<style scoped>
.docs {
  --spine: 60px;
  --reach: 36px;
  --hang: calc(var(--spine) + var(--reach));
  --header-top: 28px;
  --line-width: var(--line-width-app);
  min-height: 100dvh;
}

.docs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-5) var(--page-gutter) 18px;
}

/* The line comes in from the top of the text and ends with a black bar after it */
.docs-columns {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 760px) 200px;
  gap: var(--space-12);
  margin-bottom: calc(var(--space-12) * 2);
  padding: 0 var(--page-gutter) var(--space-6) var(--hang);
}

.docs-columns::before,
.docs-columns::after {
  content: "";
  position: absolute;
  left: var(--spine);
  transform: translateX(-50%);
}

.docs-columns::before {
  top: 0;
  bottom: 0;
  width: var(--line-width);
  background-color: var(--line);
}

.docs-columns::after {
  bottom: 0;
  width: calc(var(--line-width) + 14px);
  height: 8px;
  background-color: var(--color-text);
}

nav {
  position: sticky;
  top: var(--space-6);
  grid-column: 2;
  grid-row: 1;
  align-self: start;
}

nav a {
  display: block;
  padding-block: var(--space-1);
}

nav a:not(:hover) {
  text-decoration: none;
}

.docs-pages {
  margin-bottom: var(--space-4);
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--color-rule);
}

nav a[aria-current="page"] {
  font-weight: var(--font-weight-bold);
}

article {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  font-weight: var(--font-weight-regular);
  overflow-wrap: anywhere;
}

article :deep(:is(p, ul, ol)) {
  max-width: 68ch;
}

article :deep(:is(p, ul, ol, table)) {
  margin: 0 0 var(--space-4);
}

article :deep(h2) {
  margin: var(--space-12) 0 var(--space-3);
  font-size: 1.75rem;
  scroll-margin-top: var(--space-6);
}

article :deep(ul) {
  padding-left: 1.2em;
  list-style: square;
}

article :deep(ol) {
  padding-left: 1.4em;
  list-style: decimal;
}

article :deep(li) {
  padding-left: var(--space-1);
  margin-bottom: var(--space-1);
}

article :deep(table) {
  width: 100%;
  border-collapse: collapse;
}

article :deep(:is(th, td)) {
  padding: var(--space-2) var(--space-4) var(--space-2) 0;
  border-bottom: 1px solid var(--color-rule);
  text-align: left;
  vertical-align: top;
}

article :deep(th) {
  border-bottom: 2px solid var(--color-text);
}

article :deep(td:first-child) {
  min-width: 7em;
  font-weight: var(--font-weight-bold);
}

article :deep(code) {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.9em;
}

article :deep(pre) {
  overflow-wrap: normal;
}

@media (width < 1000px) {
  .docs-columns {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  nav {
    position: static;
    grid-column: 1;
  }

  nav ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-5);
  }

  article {
    grid-row: 2;
    margin-top: var(--space-5);
  }
}

@media (width < 768px) {
  .docs {
    --spine: 28px;
    --reach: 28px;
    --line-width: var(--line-width-narrow);
  }

  .docs-header {
    padding-block: 14px;
  }

  article :deep(td) {
    padding-right: var(--space-2);
  }
}
</style>
