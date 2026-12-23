import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { guide } from "./guide-plugin.ts";

export default defineConfig({ plugins: [vue(), guide()] });
