import { defineConfig } from "vitest/config";

export default defineConfig({
  ssr: {
    // `./outreach/execution` and `./outreach/instantly` are server-only entry
    // points. These tests run in Node with no Client Component boundary, so
    // the harness selects the same `react-server` condition a server build
    // does; without it the `server-only` marker resolves to its client guard
    // and throws on import.
    resolve: {
      conditions: ["react-server", "node", "import", "module", "default"],
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
