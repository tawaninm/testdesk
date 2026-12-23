<script setup lang="ts">
// A sentence of the app with somebody's own words in it ("Deleted <title>"): only the Thai parts are marked as Thai.
import { computed } from "vue";
import { langOf } from "./lang.ts";

const props = defineProps<{ text: string }>();
const parts = computed(() => props.text.split(/([\u0e00-\u0e7f]+(?:\s+[\u0e00-\u0e7f]+)*)/).filter(Boolean));
</script>

<template><template v-for="(part, i) in parts" :key="i"><span v-if="langOf(part)" lang="th">{{ part }}</span><template v-else>{{ part }}</template></template></template>
