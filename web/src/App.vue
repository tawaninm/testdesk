<script setup lang="ts">
import { RouterView } from "vue-router";
import LiveToast from "./components/LiveToast.vue";
</script>

<template>
  <RouterView />
  <LiveToast />
</template>
