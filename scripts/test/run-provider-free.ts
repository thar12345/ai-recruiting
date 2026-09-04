import { spawnSync } from "node:child_process";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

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
  return 0;
}

process.exitCode = runProviderFreeCommand(process.argv.slice(2));
