import { constants, type Stats } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { parseEnv } from "node:util";

function privateRegularFile(stats: Stats, ownerUid: number | undefined) {
  return (
    stats.isFile() &&
    !stats.isSymbolicLink() &&
    stats.nlink === 1 &&
    (stats.mode & 0o7777) === 0o600 &&
    stats.size <= 64 * 1024 &&
    (ownerUid === undefined || stats.uid === ownerUid)
  );
}

/** Read one selected credential without executing dotenv or changing process env. */
export async function readA5WorkflowsCredential(
  selected: Readonly<{
    selected: boolean;
    config: Readonly<{ apiKey?: string }>;
  }>,
  configurationPath: string,
  ownerUid: number | undefined,
  credentialName: "CRUSTDATA_API_KEY" | "OPENAI_API_KEY" = "CRUSTDATA_API_KEY",
): Promise<Readonly<{ apiKey?: string }>> {
  if (selected.selected) return selected.config;
  let handle: FileHandle | undefined;
  try {
    const initial = await lstat(configurationPath);
    if (!privateRegularFile(initial, ownerUid))
      throw new Error("unsafe_configuration");
    handle = await open(
      configurationPath,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const opened = await handle.stat();
    if (
      !privateRegularFile(opened, ownerUid) ||
      opened.dev !== initial.dev ||
      opened.ino !== initial.ino
    )
      throw new Error("changed_configuration");
    const buffer = Buffer.alloc(64 * 1024 + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        length,
        buffer.length - length,
        length,
      );
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    const after = await handle.stat();
    if (
      length > 64 * 1024 ||
      length !== opened.size ||
      after.size !== opened.size ||
      after.mtimeMs !== opened.mtimeMs ||
      after.ctimeMs !== opened.ctimeMs ||
      !privateRegularFile(after, ownerUid)
    )
      throw new Error("changed_configuration");
    const source = new TextDecoder("utf-8", { fatal: true }).decode(
      buffer.subarray(0, length),
    );
    const definitions = [
      ...source.matchAll(
        new RegExp(`^\\s*(?:export\\s+)?${credentialName}\\s*=`, "gmu"),
      ),
    ];
    if (definitions.length === 0) return Object.freeze({});
    if (definitions.length !== 1) throw new Error("ambiguous_configuration");
    const rawDefinition = source.match(
      new RegExp(
        `^[ \\t]*(?:export[ \\t]+)?${credentialName}[ \\t]*=([^\\r\\n]*)`,
        "mu",
      ),
    )?.[1];
    if (rawDefinition === undefined || /[$`]/u.test(rawDefinition))
      throw new Error("unsupported_configuration");
    const apiKey = parseEnv(source)[credentialName]?.trim();
    // Next can expand variables; this manual reader refuses an indirect value
    // rather than silently probing a different selected credential.
    if (apiKey === undefined || apiKey === "" || /[\s$`]/u.test(apiKey))
      throw new Error("unsupported_configuration");
    return Object.freeze({ apiKey });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return Object.freeze({});
    throw new Error("Workflows canary configuration unavailable.");
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
