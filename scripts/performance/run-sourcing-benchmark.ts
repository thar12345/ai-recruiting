import { sourcingBenchmarkTelemetry } from "./sourcing-benchmark-environment.js";
import { spawnSync } from "node:child_process";
import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import { localWebDatabaseUrl } from "../local/environment.js";

const choice = process.argv[2];
if (
  process.argv.length !== 3 ||
  (choice !== "smoke" &&
    choice !== "warm" &&
    choice !== "reliability" &&
    choice !== "results")
) {
  console.error(
    "Usage: pnpm benchmark:sourcing smoke|warm|reliability|results",
  );
  process.exitCode = 2;
} else {
  const env = providerFreeTestEnvironment({
    ...providerFreeTestEnvironment(),
    ...sourcingBenchmarkTelemetry,
    APP_ENV: "test",
    NEXT_PUBLIC_APP_ENV: "test",
    DATABASE_URL: localWebDatabaseUrl,
  });
  const commands = [
    ["local:health"],
    ["local:members:require-empty"],
    ["build:test"],
    [
      "--filter",
      "@provena/web",
      "exec",
      "playwright",
      "test",
      "--config=playwright.benchmark.config.ts",
      "--grep",
      choice === "smoke"
        ? "benchmark smoke"
        : choice === "warm"
          ? "warm paired matrix"
          : choice === "results"
            ? "results SQL comparison"
            : "benchmark reliability",
    ],
  ];
  for (const args of commands) {
    const result = spawnSync("pnpm", args, { env, stdio: "inherit" });
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
  }
}
