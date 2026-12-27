import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const stub = (name: string) => fileURLToPath(new URL(`./tests/stubs/${name}.ts`, import.meta.url));

export default defineConfig({
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
  resolve: {
    alias: {
      "@earendil-works/pi-coding-agent": stub("pi-coding-agent"),
      "@earendil-works/pi-tui": stub("pi-tui"),
    },
  },
});
