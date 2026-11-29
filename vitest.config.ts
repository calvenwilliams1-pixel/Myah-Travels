import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    // Test files share one SQLite file and create/delete real rows;
    // parallel forks collide on the write lock (SQLITE_BUSY_SNAPSHOT
    // is not retried by busy_timeout). Run files sequentially.
    fileParallelism: false,
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    include: [
      "lib/**/*.test.ts",
      "lib/**/*.test.tsx",
      "components/**/*.test.ts",
      "components/**/*.test.tsx",
      "tests/**/*.test.ts",
      "tests/**/*.test.tsx",
    ],
    exclude: ["node_modules", ".next", "scripts/**"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./"),
    },
  },
});
