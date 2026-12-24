<script setup lang="ts">
// The commands of docs/connect-ai.md with the new token in them. cypress/e2e/tokens.cy.ts compares the two.
import { computed, ref } from "vue";
import CodeBlock from "../components/CodeBlock.vue";

const props = defineProps<{ token: string }>();

const ASSISTANTS = ["Claude Code", "agy", "Another assistant"] as const;
const assistant = ref<(typeof ASSISTANTS)[number]>("Claude Code");

const address = `${window.location.origin}/api/mcp`;
const header = computed(() => `Authorization: Bearer ${props.token}`);

const steps = computed(() => {
  switch (assistant.value) {
    case "Claude Code":
      return [{ text: "Type this in Claude Code. When it asks for the token, paste the one above.", label: "Install the plugin in Claude Code", code: "/plugin install testdesk --marketplace tawaninm/testdesk" }];
    case "agy":
      return [
        { text: "Type both in a terminal. The first adds the tools and has the token in it.", label: "Add the tools to agy", code: `agy mcp add --header "${header.value}" testdesk ${address}` },
        { text: "The second adds the skill, which says how to test.", label: "Add the skill to agy", code: "agy plugin install https://github.com/tawaninm/testdesk" },
      ];
    default:
      return [
        { text: "Give it the address of the MCP server.", label: "Address of the MCP server", code: address },
        { text: "It has to send this header.", label: "Header with the token", code: header.value },
      ];
  }
});
</script>

<template>
  <div class="connect">
    <fieldset>
      <legend>Connect an AI assistant</legend>
      <div class="options">
        <label v-for="name in ASSISTANTS" :key="name">
          <input v-model="assistant" type="radio" name="assistant" :value="name" />
          <span>{{ name }}</span>
        </label>
      </div>
    </fieldset>
    <div v-for="step in steps" :key="step.label">
      <p>{{ step.text }}</p>
      <CodeBlock :code="step.code" :label="step.label" />
    </div>
    <p>
      <a href="/docs/ai" target="_blank">How to check, remove and repair it<span class="sr-only"> (opens in a new tab)</span></a>
    </p>
  </div>
</template>

<style scoped>
.connect {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-rule);
}

fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

legend {
  margin-bottom: var(--space-1);
  padding: 0;
  font-weight: var(--font-weight-bold);
}

.options {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-6);
}

label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--control-height-md);
  user-select: none; /* the token is selected when the dialog opens, and Chromium can ignore a click on selectable label text then */
  cursor: pointer;
}

input {
  width: 20px;
  height: 20px;
  margin: 0;
  cursor: pointer;
}

.connect p {
  margin-bottom: var(--space-2);
}
</style>
