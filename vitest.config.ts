import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      obsidian: resolve(process.cwd(), "tests/mocks/obsidian.ts"),
      commands: resolve(process.cwd(), "src/commands"),
      settings: resolve(process.cwd(), "src/settings.ts"),
      ui: resolve(process.cwd(), "src/ui"),
      utils: resolve(process.cwd(), "src/utils"),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.d.ts"],
      reporter: ["text"],
    },
  },
});