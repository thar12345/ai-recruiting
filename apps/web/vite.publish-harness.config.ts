import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Synthetic component executor only. No application route, environment-file load, auth or database. */
export default defineConfig({
  root: local("./e2e/publish-harness/"),
  cacheDir: local("./node_modules/.vite/publish-harness"),
  publicDir: false,
  envDir: false,
  envPrefix: [],
  plugins: [react()],
  resolve: { alias: { "@": local("./src") } },
  css: { postcss: local("./") },
  server: {
    host: "127.0.0.1",
    port: 3120,
    strictPort: true,
    cors: false,
    allowedHosts: ["127.0.0.1"],
    fs: {
      strict: true,
      allow: [
        local("./e2e/publish-harness"),
        local("./src"),
        local("./messages"),
        local("./node_modules"),
        local("../../node_modules"),
        local("../../packages/domain/src"),
        local("../../packages/application/src"),
      ],
    },
  },
});
