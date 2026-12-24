<script setup lang="ts">
import { RouterView, useRoute } from "vue-router";
import LiveToast from "./components/LiveToast.vue";
import { useAuthStore } from "./stores/auth.ts";
import { IconRetry } from "./icons.ts";

const auth = useAuthStore();
const route = useRoute();
const reload = (): void => window.location.reload();
</script>

<template>
  <!-- verify-email says it itself, because a reload would lose the token of the link -->
  <main v-if="auth.unreachable && route.name !== 'verify-email'" class="unreachable">
    <h1>testdesk does not answer</h1>
    <p role="status">The server could not be reached. Check your connection, then try again.</p>
    <button type="button" class="btn btn-primary" @click="reload"><IconRetry />Retry</button>
  </main>
  <RouterView v-else />
  <LiveToast />
</template>

<style scoped>
.unreachable {
  max-width: 560px;
  padding: var(--space-8) var(--space-4);
}

.unreachable p {
  margin: var(--space-3) 0 var(--space-6);
}
</style>
