import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const config = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@provena/config",
              message:
                "The config package has no root export; use a workflows-approved subpath.",
            },
            {
              name: "@provena/testkit",
              message:
                "The workflows production boundary cannot import test-only code.",
            },
            {
              name: "react",
              message: "The workflows deployable has no React UI.",
            },
            {
              name: "react-dom",
              message: "The workflows deployable has no React UI.",
            },
          ],
          patterns: [
            {
              group: [
                "@provena/*/src",
                "@provena/*/src/**",
                "@provena/*/generated",
                "@provena/*/generated/**",
              ],
              message:
                "Import the package's reviewed public export instead of a private path.",
            },
            {
              regex: "^@provena/config/(?!(?:workflows|workflows-readiness)$)",
              message:
                "The workflows deployable may import only its reviewed config subpaths.",
            },
            {
              group: ["@provena/testkit/**", "@provena/web", "@provena/web/**"],
              message:
                "The workflows production boundary cannot import web or test code.",
            },
            {
              group: [
                "@provena/agent-tools/confirmation",
                "@provena/application/agent-proposal-confirmation",
              ],
              message:
                "Confirming a proposed action belongs to the web confirm action; the workflows deployable has no path to the confirm door.",
            },
            {
              group: ["react/**", "react-dom/**"],
              message: "The workflows deployable has no React UI.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default config;
