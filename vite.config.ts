/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],

  optimizeDeps: {
    include: ["react", "react-dom"],
  },

  // Build configuration
  build: {
    target: "esnext",
    rollupOptions: {
      output: {
        // Keep React, React-DOM, and the scheduler they depend on together to
        // avoid a circular chunk dependency (which caused a blank-page error).
        manualChunks: (id) => {
          if (!id.includes("node_modules")) {
            // Rollup's shared CommonJS helper module is virtual (no
            // node_modules path). Pin it with React so every vendor chunk
            // imports it one-way instead of landing in a chunk that
            // itself depends on React (which re-creates a cycle).
            return id.includes("commonjsHelpers") ? "react-vendor" : undefined;
          }
          if (/node_modules\/(react|react-dom|scheduler|react-is)\//.test(id)) {
            return "react-vendor";
          }
          if (/node_modules\/(recharts|victory-vendor|d3-[^/]+|internmap|decimal\.js-light|react-smooth|recharts-scale|es-toolkit|@reduxjs\/toolkit|react-redux|redux|redux-thunk|reselect|immer|eventemitter3|use-sync-external-store|tiny-invariant)\//.test(id)) {
            return "charts-vendor";
          }
          return "vendor";
        },
      },
    },
  },

  // Server configuration for development
  server: {
    fs: {
      // Allow serving files from one level up
      allow: [".."],
    },
  },

  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
});
