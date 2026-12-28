import { createWebBrandPlugin } from "create-threenative";
import { defineConfig } from "vite";

// The brand plugin loads threenative.config.ts and writes the marker `game.start()` requires.
export default defineConfig({ plugins: [createWebBrandPlugin()] });
