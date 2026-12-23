<script setup lang="ts">
// Above the projects while the email is not verified: what that means and the two ways to change it.
import { IconMail } from "../icons.ts";
import { useProvidersStore } from "../stores/providers.ts";
import ProviderLinks from "./ProviderLinks.vue";
import { useResend } from "./use-resend.ts";

defineProps<{ email: string }>();

const providers = useProvidersStore();
const { sending, resend } = useResend();
</script>

<template>
  <section class="unverified" data-stop aria-label="Email not verified">
    <p class="stop-line wrap-anywhere">
      <b>{{ email }} is not verified yet, so nobody can add you to their project.</b> Your own projects work.
    </p>
    <p v-if="providers.providers.length > 0">
      Log in with Google or GitHub using this address (your password stops working then), or open the link in our mail.
    </p>
    <p v-else>To verify it, open the link in our mail.</p>
    <div class="ways">
      <ProviderLinks next="/projects" />
      <button type="button" class="btn btn-sm" :disabled="sending" @click="resend"><IconMail />Send again</button>
    </div>
  </section>
</template>

<style scoped>
.unverified {
  display: grid;
  gap: var(--space-3);
  max-width: 68ch;
  margin-bottom: var(--space-10);
}

.ways {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
</style>
