import { constants } from "node:fs";
import { lstat, mkdir, open, type FileHandle } from "node:fs/promises";
import { join, resolve } from "node:path";

/** Local operator evidence only. Never delete this journal to retry uncertainty. */
export function createA5CanaryJournal(
  directory: string,
  ownerUid: number | undefined,
) {
  let handle: FileHandle | undefined;
  return {
    async claim(
      input: Readonly<{
        caseId: string;
        requestChecksum: string;
        sourceSha: string;
      }>,
    ) {
      if (
        handle !== undefined ||
        // Lowercase letters, digits and underscores only: a case id can never
        // form a path, a hidden file or another case's journal name.
        !/^[a-z][a-z0-9_]{0,63}$/u.test(input.caseId) ||
        !/^[0-9a-f]{64}$/u.test(input.requestChecksum) ||
        !/^[0-9a-f]{40}$/u.test(input.sourceSha)
      )
        return false;
      if (resolve(directory) !== directory)
        throw new Error("Invalid canary journal path.");
      await mkdir(directory, { mode: 0o700 }).catch((error: unknown) => {
        if (
          typeof error !== "object" ||
          error === null ||
          !("code" in error) ||
          error.code !== "EEXIST"
        )
          throw new Error("Canary journal unavailable.");
      });
      const stats = await lstat(directory);
      if (
        !stats.isDirectory() ||
        stats.isSymbolicLink() ||
        (stats.mode & 0o7777) !== 0o700 ||
        (ownerUid !== undefined && stats.uid !== ownerUid)
      )
        throw new Error("Unsafe canary journal directory.");
      // The key intentionally excludes sourceSha: a code-only change cannot
      // repeat the same paid request under the same operator packet.
      const filename = join(
        directory,
        `${input.caseId}-${input.requestChecksum}.jsonl`,
      );
      try {
        handle = await open(
          filename,
          constants.O_WRONLY |
            constants.O_CREAT |
            constants.O_EXCL |
            constants.O_NOFOLLOW,
          0o600,
        );
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "EEXIST"
        )
          return false;
        throw new Error("Canary journal unavailable.");
      }
      await handle.writeFile(
        `${JSON.stringify({ ...input, state: "possible_dispatch" })}\n`,
      );
      await handle.sync();
      const parent = await open(
        directory,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        await parent.sync();
      } finally {
        await parent.close();
      }
      return true;
    },
    async finish(report: unknown) {
      if (handle === undefined) return;
      await handle.writeFile(
        `${JSON.stringify({ state: "reported", report })}\n`,
      );
      await handle.sync();
    },
    async close() {
      await handle?.close();
      handle = undefined;
    },
  };
}
