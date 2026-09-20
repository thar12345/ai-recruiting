import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { arch, platform } from "node:os";
import path from "node:path";

export const ageVersion = "v1.3.1";
/** Digests from the official GitHub release asset metadata; no latest installer. */
export const ageReleaseDigests: Readonly<Record<string, string>> = {
  "darwin-arm64":
    "01120ea2cbf0463d4c6bd767f99f3271bbed1cdc8a9aa718a76ba1fe4f01998b",
  "darwin-amd64":
    "2b233301ad21ab7b1eabd9ae1198a164005fa4928fcdd745d47c39f8593209d7",
  "linux-amd64":
    "bdc69c09cbdd6cf8b1f333d372a1f58247b3a33146406333e30c0f26e8f51377",
};

export function runStagingBackupCommand(
  command: string,
  args: readonly string[],
): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    env: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 20 * 60_000,
  });
  if (
    result.status !== 0 ||
    result.error !== undefined ||
    result.signal !== null
  )
    throw new Error("staging_backup_command_failed");
  return result.stdout;
}

export function verifyAgeRelease(bytes: Uint8Array, target: string): void {
  const expected = ageReleaseDigests[target];
  if (
    expected === undefined ||
    createHash("sha256").update(bytes).digest("hex") !== expected
  )
    throw new Error("staging_backup_age_integrity_failed");
}

export async function installStagingBackupAge(
  directory: string,
): Promise<{ age: string; keygen: string }> {
  const target = `${platform()}-${arch() === "x64" ? "amd64" : arch()}`;
  if (ageReleaseDigests[target] === undefined)
    throw new Error("staging_backup_age_platform_unsupported");
  await mkdir(directory, { mode: 0o700 });
  const response = await fetch(
    `https://github.com/FiloSottile/age/releases/download/${ageVersion}/age-${ageVersion}-${target}.tar.gz`,
    { signal: AbortSignal.timeout(60_000) },
  );
  if (!response.ok) throw new Error("staging_backup_age_download_failed");
  const bytes = new Uint8Array(await response.arrayBuffer());
  verifyAgeRelease(bytes, target);
  const archive = path.join(directory, "release.tar.gz");
  await writeFile(archive, bytes, { flag: "wx", mode: 0o600 });
  runStagingBackupCommand("tar", ["-xzf", archive, "-C", directory]);
  const age = path.join(directory, "age", "age");
  const keygen = path.join(directory, "age", "age-keygen");
  await chmod(age, 0o700);
  await chmod(keygen, 0o700);
  if (runStagingBackupCommand(age, ["--version"]).trim() !== ageVersion)
    throw new Error("staging_backup_age_version_mismatch");
  return { age, keygen };
}
