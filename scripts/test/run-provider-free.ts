import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

import { findMarkerInClientChunks } from "../architecture/verify-web-client-bundle.js";
import { firstNameGenderData } from "../../packages/domain/src/first-name-gender-data.js";

const failureMessage = "The provider-free test command failed.";
const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

const commands = Object.freeze({
  "build-web": ["build"],
  "build-workflows": ["build:workflows"],
} as const);

export function runProviderFreeCommand(arguments_: readonly string[]): number {
  const commandName = arguments_[0];
  if (
    arguments_.length !== 1 ||
    commandName === undefined ||
    !(commandName in commands)
  ) {
    console.error(failureMessage);
    return 2;
  }
  const command = commands[commandName as keyof typeof commands];
  const result = spawnSync(pnpmCommand, command, {
    env: providerFreeTestEnvironment(),
    stdio: "inherit",
  });
  if (result.status !== 0 || result.signal !== null) {
    console.error(failureMessage);
    return 1;
  }
  if (commandName === "build-web") {
    const finding = findMarkerInClientChunks(
      fileURLToPath(new URL("../../apps/web/.next/static", import.meta.url)),
      firstNameGenderData.marker,
    );
    if (finding.outcome === "missing_build") {
      console.error("The web client build output was not found.");
      return 1;
    }
    if (finding.outcome === "marker_found") {
      console.error("The first-name table reached a web client chunk.");
      for (const file of finding.files) {
        console.error(file);
      }
      return 1;
    }
  }
  return 0;
}

process.exitCode = runProviderFreeCommand(process.argv.slice(2));
