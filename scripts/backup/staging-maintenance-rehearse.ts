import assert from "node:assert/strict";
import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runStagingBackupCommand } from "./staging-maintenance-age.js";
import { stagingFileRecord } from "./staging-maintenance-inventory.js";
import {
  safeStagingArchivePath,
  verifyStagingMaintenanceRestore,
  verifyStagingRestoreBundle,
} from "./staging-maintenance-restore.js";

/** Capture creates only regular files and directories with fixed private names.
 * Reject link/device members and traversal before extracting decrypted bytes. */
export function verifyStagingTarInventory(
  names: string,
  verbose: string,
): void {
  const entries = names.trimEnd().split("\n");
  const kinds = verbose.trimEnd().split("\n");
  assert.ok(
    entries.length > 1 &&
      entries.length <= 100_000 &&
      entries.length === kinds.length,
  );
  const seen = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    assert.ok(entry.startsWith("./") && !seen.has(entry));
    seen.add(entry);
    assert.ok(kinds[i]?.startsWith("-") || kinds[i]?.startsWith("d"));
    if (entry === "./") {
      assert.ok(kinds[i]?.startsWith("d"));
      continue;
    }
    const relative = entry.slice(2).replace(/\/$/, "");
    const directories = ["database", "platform", "storage", "storage/objects"];
    assert.ok(
      relative === "manifest.json" ||
        directories.includes(relative) ||
        safeStagingArchivePath(relative),
    );
    assert.equal(entry.endsWith("/"), kinds[i]?.startsWith("d"));
  }
  assert.ok(seen.has("./manifest.json"));
}

/** This explicit local command never uploads the identity or plaintext. */
export async function rehearseStagingMaintenanceArtifact(
  directory: string,
  expectedProjectRef: string,
) {
  assert.ok(
    path.isAbsolute(directory) && /^[a-z]{20}$/.test(expectedProjectRef),
  );
  const stat = await lstat(directory);
  assert.ok(
    stat.isDirectory() && !stat.isSymbolicLink() && (stat.mode & 0o077) === 0,
  );
  const identity = path.join(directory, "identity.agekey");
  const identityStat = await lstat(identity);
  assert.ok(
    identityStat.isFile() &&
      !identityStat.isSymbolicLink() &&
      (identityStat.mode & 0o077) === 0,
  );
  const retention = JSON.parse(
    await readFile(path.join(directory, "retention.json"), "utf8"),
  ) as Record<string, unknown>;
  assert.equal(retention.formatVersion, 1);
  assert.ok(
    retention.environment === "staging" ||
      (retention.environment === "production" &&
        expectedProjectRef === "rnhlaavrhzcjalzhsomi"),
  );
  assert.equal(retention.projectRef, expectedProjectRef);
  assert.match(String(retention.gitSha), /^[0-9a-f]{40}$/);
  assert.equal(
    runStagingBackupCommand("git", ["rev-parse", "HEAD"]).trim(),
    retention.gitSha,
    "rehearse the exact captured code revision",
  );
  runStagingBackupCommand("git", ["diff", "--quiet", "HEAD", "--"]);
  const recipient = (
    await readFile(path.join(directory, "recipient.txt"), "utf8")
  ).trim();
  assert.equal(retention.recipient, recipient);
  const encrypted = path.join(directory, "snapshot.tar.age");
  assert.deepEqual(
    await stagingFileRecord(encrypted, "snapshot.tar.age"),
    retention.encrypted,
  );
  const work = path.join(directory, "rehearsal");
  await mkdir(work, { mode: 0o700 }); // Exclusive; never replace another rehearsal.
  const tarball = path.join(work, "snapshot.tar");
  const bundle = path.join(work, "bundle");
  await mkdir(bundle, { mode: 0o700 });
  try {
    const age = path.join(directory, "tools", "age", "age");
    runStagingBackupCommand(age, [
      "--decrypt",
      "--identity",
      identity,
      "--output",
      tarball,
      encrypted,
    ]);
    verifyStagingTarInventory(
      runStagingBackupCommand("tar", ["-tf", tarball]),
      runStagingBackupCommand("tar", ["-tvf", tarball]),
    );
    runStagingBackupCommand("tar", [
      "-xf",
      tarball,
      "--no-same-owner",
      "--no-same-permissions",
      "-C",
      bundle,
    ]);
    const manifest = await verifyStagingRestoreBundle(
      bundle,
      expectedProjectRef,
    );
    assert.equal(manifest.backupId, retention.backupId);
    assert.equal(manifest.gitSha, retention.gitSha);
    const result = await verifyStagingMaintenanceRestore(
      bundle,
      expectedProjectRef,
    );
    await writeFile(
      path.join(directory, "restore-proof.json"),
      JSON.stringify({
        ...result,
        gitSha: retention.gitSha,
        encrypted: retention.encrypted,
        completedAt: new Date().toISOString(),
      }),
      { flag: "wx", mode: 0o600 },
    );
    return result;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function main() {
  try {
    assert.equal(process.argv.length, 4);
    const result = await rehearseStagingMaintenanceArtifact(
      process.argv[2]!,
      process.argv[3]!,
    );
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch {
    process.stderr.write(
      "Staging restore rehearsal failed; no hosted data was changed.\n",
    );
    process.exitCode = 1;
  }
}
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  void main();
