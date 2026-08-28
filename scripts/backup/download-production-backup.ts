import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  loadProductionBackupRestoreConfig,
  type ProductionBackupDestinationConfig,
} from "../../packages/config/src/backup.js";
import {
  systemCommandRunner,
  type CommandRunner,
} from "./create-production-backup.js";
import { isBackupId, type ProductionBackupManifest } from "./manifest.js";
import { downloadProductionBackup } from "./verify-production-backup-recovery.js";

const failureMessage = "Production backup download failed.";

interface DownloadCliDependencies {
  readonly download: (
    backupId: string,
    bundleRoot: string,
    config: ProductionBackupDestinationConfig,
    runner: CommandRunner,
  ) => Promise<ProductionBackupManifest>;
  readonly loadConfig: () => ProductionBackupDestinationConfig;
  readonly runner: CommandRunner;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

function normalizedArguments(arguments_: readonly string[]): readonly string[] {
  return arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
}

export async function runProductionBackupDownloadCli(
  arguments_: readonly string[],
  dependencies: DownloadCliDependencies,
): Promise<number> {
  const normalized = normalizedArguments(arguments_);
  const backupId = normalized[0];
  const bundleRoot = normalized[1];
  if (
    normalized.length !== 2 ||
    backupId === undefined ||
    bundleRoot === undefined ||
    !isBackupId(backupId) ||
    !path.isAbsolute(bundleRoot)
  ) {
    dependencies.stderr(
      "Usage: pnpm backup:production:download -- <backup-id> <absolute-bundle-directory>",
    );
    return 2;
  }

  try {
    const manifest = await dependencies.download(
      backupId,
      bundleRoot,
      dependencies.loadConfig(),
      dependencies.runner,
    );
    dependencies.stdout(
      `Production backup download passed (${manifest.files.length} retained files).`,
    );
    return 0;
  } catch {
    dependencies.stderr(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runProductionBackupDownloadCli(process.argv.slice(2), {
    download: downloadProductionBackup,
    loadConfig: loadProductionBackupRestoreConfig,
    runner: systemCommandRunner(),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
