import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import {
  lstat,
  open,
  realpath,
  rename,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { localSupabaseIdentity } from "../database/supabase-identity.js";

const maximumConfigurationBytes = 64 * 1_024;
const privateMode = 0o600;
const fixedFailureMessage = "Local AI configuration was not changed.";
const fixedSuccessMessage =
  "Local AI configuration was saved. Restart owned workflows before verification.";
const usageMessage = "Usage: pnpm local:ai:configure";
const credentialPattern = /^sk-[A-Za-z0-9_-]{17,509}$/u;

export const localAiConfigurationPath = path.join(
  localSupabaseIdentity.workdir,
  "apps",
  "workflows",
  ".env.local",
);

export interface LocalAiConfigFileOperations {
  readonly inspect: (filePath: string) => Promise<Stats>;
  readonly open: (
    filePath: string,
    flags: number,
    mode?: number,
  ) => Promise<FileHandle>;
  readonly realpath: (filePath: string) => Promise<string>;
  readonly rename: (source: string, destination: string) => Promise<void>;
  readonly temporarySuffix: () => string;
  readonly unlink: (filePath: string) => Promise<void>;
}

export interface LocalAiConfigWriteOptions {
  readonly configurationPath: string;
  readonly expectedDirectory: string;
  readonly operations: LocalAiConfigFileOperations;
}

export interface LocalAiConfigCliDependencies {
  readonly readCredential: () => Promise<string>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
  readonly writeCredential: (credential: string) => Promise<void>;
}

const systemFileOperations: LocalAiConfigFileOperations = Object.freeze({
  inspect: lstat,
  open,
  realpath,
  rename,
  temporarySuffix: () => `${process.pid}.${randomUUID()}`,
  unlink,
});

const systemWriteOptions: LocalAiConfigWriteOptions = Object.freeze({
  configurationPath: localAiConfigurationPath,
  expectedDirectory: path.dirname(localAiConfigurationPath),
  operations: systemFileOperations,
});

function fail(): never {
  throw new Error(fixedFailureMessage);
}

function isPrivateRegularFile(stats: Stats): boolean {
  const getuid = process.getuid;
  return (
    stats.isFile() &&
    !stats.isSymbolicLink() &&
    stats.nlink === 1 &&
    (stats.mode & 0o7777) === privateMode &&
    stats.size >= 0 &&
    stats.size <= maximumConfigurationBytes &&
    (getuid === undefined || stats.uid === getuid())
  );
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

async function close(handle: FileHandle | undefined): Promise<boolean> {
  if (handle === undefined) return true;
  try {
    await handle.close();
    return true;
  } catch {
    return false;
  }
}

async function removeTemporary(
  operations: LocalAiConfigFileOperations,
  temporaryPath: string,
): Promise<void> {
  try {
    await operations.unlink(temporaryPath);
  } catch {
    // The caller still receives one fixed failure and the destination is intact.
  }
}

export function normalizeOpenAiCredential(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    !credentialPattern.test(value)
  ) {
    fail();
  }
  return value;
}

export function renderWorkflowsAiConfiguration(
  contents: string,
  suppliedCredential: unknown,
): string {
  if (Buffer.byteLength(contents, "utf8") > maximumConfigurationBytes) fail();
  const credential = normalizeOpenAiCredential(suppliedCredential);
  const assignment = /^(\s*(?:export\s+)?OPENAI_API_KEY\s*=)([^\r\n]*)$/gmu;
  const matches = [...contents.matchAll(assignment)];
  if (matches.length > 1) fail();
  if (matches.length === 0) {
    const separator =
      contents.length === 0 || contents.endsWith("\n") ? "" : "\n";
    return `${contents}${separator}OPENAI_API_KEY=${credential}\n`;
  }
  return contents.replace(
    assignment,
    (_line, prefix: string, previous: string) => {
      const comment = /\s+#.*$/u.exec(previous)?.[0] ?? "";
      return `${prefix}${credential}${comment}`;
    },
  );
}

export async function writeLocalAiCredential(
  suppliedCredential: unknown,
  options: LocalAiConfigWriteOptions = systemWriteOptions,
): Promise<void> {
  const credential = normalizeOpenAiCredential(suppliedCredential);
  const { configurationPath, expectedDirectory, operations } = options;
  if (
    path.basename(configurationPath) !== ".env.local" ||
    path.dirname(configurationPath) !== expectedDirectory ||
    path.normalize(expectedDirectory) !== expectedDirectory ||
    !path.isAbsolute(expectedDirectory)
  ) {
    fail();
  }

  let readHandle: FileHandle | undefined;
  let writeHandle: FileHandle | undefined;
  let temporaryPath = "";
  let moved = false;
  try {
    if ((await operations.realpath(expectedDirectory)) !== expectedDirectory)
      fail();
    const initial = await operations.inspect(configurationPath);
    if (!isPrivateRegularFile(initial)) fail();
    readHandle = await operations.open(
      configurationPath,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const opened = await readHandle.stat();
    if (!isPrivateRegularFile(opened) || !sameFile(initial, opened)) fail();
    const contents = await readHandle.readFile({ encoding: "utf8" });
    if (!(await close(readHandle))) fail();
    readHandle = undefined;
    const rendered = renderWorkflowsAiConfiguration(contents, credential);

    temporaryPath = `${configurationPath}.${operations.temporarySuffix()}.tmp`;
    writeHandle = await operations.open(
      temporaryPath,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      privateMode,
    );
    await writeHandle.writeFile(rendered, { encoding: "utf8" });
    await writeHandle.chmod(privateMode);
    await writeHandle.sync();
    const temporaryStats = await writeHandle.stat();
    if (!isPrivateRegularFile(temporaryStats)) fail();
    if (!(await close(writeHandle))) fail();
    writeHandle = undefined;

    const current = await operations.inspect(configurationPath);
    if (!isPrivateRegularFile(current) || !sameFile(initial, current)) fail();
    await operations.rename(temporaryPath, configurationPath);
    moved = true;
    const written = await operations.inspect(configurationPath);
    if (!isPrivateRegularFile(written)) fail();
  } catch {
    fail();
  } finally {
    await close(readHandle);
    await close(writeHandle);
    if (!moved && temporaryPath !== "") {
      await removeTemporary(operations, temporaryPath);
    }
  }
}

export async function runLocalAiConfigCli(
  arguments_: readonly string[],
  dependencies: LocalAiConfigCliDependencies,
): Promise<number> {
  if (arguments_.length !== 0) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const credential = await dependencies.readCredential();
    await dependencies.writeCredential(credential);
    dependencies.stdout(fixedSuccessMessage);
    return 0;
  } catch {
    dependencies.stderr(fixedFailureMessage);
    return 1;
  }
}

async function readHiddenCredential(): Promise<string> {
  const input = process.stdin;
  const output = process.stdout;
  if (
    input.isTTY !== true ||
    output.isTTY !== true ||
    input.setRawMode === undefined
  ) {
    fail();
  }
  output.write("OpenAI API key: ");
  return await new Promise<string>((resolve, reject) => {
    let value = "";
    let finished = false;
    const finish = (result?: string): void => {
      if (finished) return;
      finished = true;
      input.removeListener("data", onData);
      input.removeListener("error", onError);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
      if (result === undefined) reject(new Error(fixedFailureMessage));
      else resolve(result);
    };
    const onError = (): void => finish();
    const onData = (data: Buffer): void => {
      for (const byte of data) {
        if (byte === 3) return finish();
        if (byte === 10 || byte === 13) return finish(value);
        if (byte === 8 || byte === 127) value = value.slice(0, -1);
        else if (byte >= 33 && byte <= 126) {
          if (value.length >= 512) return finish();
          value += String.fromCharCode(byte);
        }
      }
    };
    input.on("data", onData);
    input.once("error", onError);
    try {
      input.setRawMode(true);
      input.resume();
    } catch {
      finish();
    }
  });
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalAiConfigCli(process.argv.slice(2), {
    readCredential: readHiddenCredential,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
    writeCredential: (credential) => writeLocalAiCredential(credential),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
