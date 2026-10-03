import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export type ClientBundleFinding =
  | Readonly<{ outcome: "clean"; scannedFileCount: number }>
  | Readonly<{ outcome: "missing_build" }>
  | Readonly<{ outcome: "marker_found"; files: readonly string[] }>;

function listJavaScriptFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listJavaScriptFiles(path));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push(path);
    }
  }
  return files;
}

/** Reads every `.js` file under `staticDirectory`, recursively. A missing
 * directory or one with no `.js` file is `missing_build`, so an absent build
 * cannot pass as clean. */
export function findMarkerInClientChunks(
  staticDirectory: string,
  marker: string,
): ClientBundleFinding {
  if (
    statSync(staticDirectory, { throwIfNoEntry: false })?.isDirectory() !== true
  ) {
    return { outcome: "missing_build" };
  }
  const files = listJavaScriptFiles(staticDirectory).sort();
  if (files.length === 0) {
    return { outcome: "missing_build" };
  }
  const found = files.filter((file) =>
    readFileSync(file, "utf8").includes(marker),
  );
  return found.length === 0
    ? { outcome: "clean", scannedFileCount: files.length }
    : { outcome: "marker_found", files: found };
}
