/// <reference types="vitest/config" />
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    target: "es2022",
    // MapLibre GL is ~1 MB minified on its own (it's a WebGL renderer); everything
    // else is small. Vendor chunks keep it cacheable across deploys.
    chunkSizeWarningLimit: 1100,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "maplibre", test: /node_modules[\\/]maplibre-gl/ },
            { name: "codemirror", test: /node_modules[\\/](@codemirror|@lezer|codemirror|crelt|style-mod|w3c-keyname)/ },
          ],
        },
      },
    },
  },
  worker: {
    format: "es",
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
