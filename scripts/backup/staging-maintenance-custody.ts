import { chmod, lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { rehearseStagingMaintenanceArtifact } from "./staging-maintenance-rehearse.js";
import { pathToFileURL } from "node:url";
import {
  installStagingBackupAge,
  runStagingBackupCommand,
} from "./staging-maintenance-age.js";

export function validateStagingCustodyLocation(
  repository: string,
  backupId: string,
): string {
  if (
    !path.isAbsolute(repository) ||
    /^\/(?:private\/)?tmp(?:\/|$)/.test(repository) ||
    repository.includes("/T/") ||
    !/^\d{4}-\d{2}-\d{2}-[a-zA-Z0-9][a-zA-Z0-9-]{0,79}$/.test(backupId)
  )
    throw new Error("staging_backup_custody_invalid");
  return path.join(repository, ".provena-staging-backups", backupId);
}

/** Explicit local command only. Creates a dedicated new identity, never reads existing ones. */
export async function prepareStagingBackupCustody(
  repository: string,
  backupId: string,
): Promise<{ directory: string; identity: string; recipient: string }> {
  const root = await realpath(repository);
  const directory = validateStagingCustodyLocation(root, backupId);
  if (
    runStagingBackupCommand("git", [
      "-C",
      root,
      "rev-parse",
      "--show-toplevel",
    ]).trim() !== root
  )
    throw new Error("staging_backup_custody_invalid");
  // Require this dedicated path to be ignored before installing tools or writing key bytes.
  runStagingBackupCommand("git", [
    "-C",
    root,
    "check-ignore",
    "--quiet",
    ".provena-staging-backups/probe",
  ]);
  const parent = path.dirname(directory);
  try {
    await mkdir(parent, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const parentStat = await lstat(parent);
  if (
    !parentStat.isDirectory() ||
    parentStat.isSymbolicLink() ||
    (parentStat.mode & 0o077) !== 0
  )
    throw new Error("staging_backup_custody_permissions_invalid");
  await mkdir(directory, { mode: 0o700 }); // Exclusive; no overwrite or reuse of an old key.
  const tools = await installStagingBackupAge(path.join(directory, "tools"));
  const identity = path.join(directory, "identity.agekey");
  runStagingBackupCommand(tools.keygen, ["-o", identity]);
  await chmod(identity, 0o600);
  const recipient = runStagingBackupCommand(tools.keygen, [
    "-y",
    identity,
  ]).trim();
  if (!/^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(recipient))
    throw new Error("staging_backup_recipient_invalid");
  await writeFile(path.join(directory, "recipient.txt"), `${recipient}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  await writeFile(
    path.join(directory, "CUSTODY.txt"),
    "Retain identity.agekey and the encrypted snapshot downloaded here. The private identity must never be uploaded to GitHub or pasted into logs. A retained archive is not restore proof until the isolated restore and migration verifier succeeds.\n",
    { flag: "wx", mode: 0o600 },
  );
  return { directory, identity, recipient };
}

async function main(): Promise<void> {
  try {
    if (process.argv[2] === "--verify") {
      const [, , , directory, projectRef] = process.argv;
      if (!directory || !projectRef || process.argv.length !== 5)
        throw new Error("invalid_arguments");
      const proof = await rehearseStagingMaintenanceArtifact(
        directory,
        projectRef,
      );
      process.stdout.write(`${JSON.stringify(proof)}\n`);
      return;
    }
    const [, , repository, backupId] = process.argv;
    if (!repository || !backupId || process.argv.length !== 4)
      throw new Error("invalid_arguments");
    const result = await prepareStagingBackupCustody(repository, backupId);
    process.stdout.write(`${JSON.stringify(result)}\n`); // Paths and public recipient only.
  } catch {
    process.stderr.write(
      "Staging backup custody operation failed; no existing identity was replaced.\n",
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  void main();
