import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const image =
  "inngest/inngest@sha256:d5365a31f8bf504dc2d54ddd114fcdc1a0413f8b57a450365c095ab6234ad8c2";

type SignalListener = () => void;

export interface ProcessHandle {
  kill(signal: NodeJS.Signals): boolean;
  once(event: "error", listener: (error: Error) => void): ProcessHandle;
  once(event: "exit", listener: (code: number | null) => void): ProcessHandle;
}

export interface InngestDevRuntime {
  platform: NodeJS.Platform;
  processId: number;
  spawnProcess(
    command: string,
    arguments_: readonly string[],
    stdio: "ignore" | "inherit",
  ): ProcessHandle;
  onSignal(signal: NodeJS.Signals, listener: SignalListener): void;
  offSignal(signal: NodeJS.Signals, listener: SignalListener): void;
}

export function inngestContainerName(processId: number): string {
  return `provena-inngest-dev-${processId}`;
}

export function inngestDockerArguments(
  platform: NodeJS.Platform,
  containerName: string,
): string[] {
  const linux = platform === "linux";
  const networkArguments = linux
    ? ["--network", "host"]
    : [
        "--add-host",
        "host.docker.internal:host-gateway",
        "-p",
        "127.0.0.1:8288:8288",
        "-p",
        "127.0.0.1:8289:8289",
      ];
  const host = linux ? "127.0.0.1" : "0.0.0.0";
  const workflowHost = linux ? "127.0.0.1" : "host.docker.internal";

  return [
    "run",
    "--rm",
    "--name",
    containerName,
    ...networkArguments,
    image,
    "inngest",
    "dev",
    "--host",
    host,
    "--no-discovery",
    "--sdk-url",
    `http://${workflowHost}:3001/api/inngest`,
  ];
}

function waitForCompletion(child: ProcessHandle): Promise<number> {
  return new Promise<number>((resolve) => {
    child.once("error", () => resolve(1));
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function removeContainer(
  runtime: InngestDevRuntime,
  containerName: string,
): Promise<void> {
  let cleanup: ProcessHandle;
  try {
    cleanup = runtime.spawnProcess(
      "docker",
      ["rm", "--force", containerName],
      "ignore",
    );
  } catch {
    return;
  }
  await waitForCompletion(cleanup);
}

export async function runInngestDev(
  runtime: InngestDevRuntime,
): Promise<number> {
  const containerName = inngestContainerName(runtime.processId);
  let child: ProcessHandle;
  try {
    child = runtime.spawnProcess(
      "docker",
      inngestDockerArguments(runtime.platform, containerName),
      "inherit",
    );
  } catch {
    await removeContainer(runtime, containerName);
    return 1;
  }

  const onSigint = () => child.kill("SIGINT");
  const onSigterm = () => child.kill("SIGTERM");
  runtime.onSignal("SIGINT", onSigint);
  runtime.onSignal("SIGTERM", onSigterm);

  const code = await waitForCompletion(child);
  runtime.offSignal("SIGINT", onSigint);
  runtime.offSignal("SIGTERM", onSigterm);
  await removeContainer(runtime, containerName);
  return code;
}

const systemRuntime: InngestDevRuntime = {
  platform: process.platform,
  processId: process.pid,
  spawnProcess: (command, arguments_, stdio) =>
    spawn(command, [...arguments_], { stdio }),
  onSignal: (signal, listener) => process.on(signal, listener),
  offSignal: (signal, listener) => process.off(signal, listener),
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void runInngestDev(systemRuntime)
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error("Unable to start the local Inngest dev server.");
      process.exitCode = 1;
    });
}
