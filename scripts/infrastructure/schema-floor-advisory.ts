import { spawnSync } from "node:child_process";
import { compatible, schemaWindow } from "./release-batches.ts";

const SOURCE = "packages/database/src/schema-compatibility.ts";
const SHA = /^[a-f0-9]{40}$/u;

export type FloorAdvisory =
  | { readonly kind: "ordinary" }
  | {
      readonly kind: "maintenance_required";
      readonly baseMaximum: number;
      readonly headFloor: number;
    }
  | { readonly kind: "unreadable" };

/**
 * Applies the release controller's own compatibility rule to a pull request.
 * The base commit stands in for the serving runtimes: production and staging
 * never run code newer than main, so a head the base cannot overlap will also
 * be blocked by the controller as `maintenance_required`.
 */
export function floorAdvisory(
  baseSource: string | null,
  headSource: string | null,
): FloorAdvisory {
  if (baseSource === null || headSource === null) return { kind: "unreadable" };
  let base: ReturnType<typeof schemaWindow>;
  let head: ReturnType<typeof schemaWindow>;
  try {
    base = schemaWindow(baseSource);
    head = schemaWindow(headSource);
  } catch {
    return { kind: "unreadable" };
  }
  if (compatible(head, base)) return { kind: "ordinary" };
  return {
    kind: "maintenance_required",
    baseMaximum: base.maximum,
    headFloor: head.floor,
  };
}

export function advisoryMessage(advisory: FloorAdvisory): string | null {
  if (advisory.kind === "ordinary") return null;
  if (advisory.kind === "unreadable")
    return `Could not compare ${SOURCE} between base and head; check the schema floor by hand before merging.`;
  return `This PR raises MINIMUM_RUNTIME_SCHEMA_REVISION to ${advisory.headFloor}, past the base runtime maximum ${advisory.baseMaximum}. After merge the release controller blocks it as maintenance_required, and production needs a maintenance window before anything on main ships.`;
}

function read(sha: string): string | null {
  const result = spawnSync("git", ["show", `${sha}:${SOURCE}`], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
  });
  return result.status === 0 ? result.stdout : null;
}

function main(argv: readonly string[]): void {
  const [base, head] = argv;
  if (
    base === undefined ||
    head === undefined ||
    !SHA.test(base) ||
    !SHA.test(head)
  )
    throw new Error("usage: schema-floor-advisory.ts <base-sha> <head-sha>");
  const message = advisoryMessage(floorAdvisory(read(base), read(head)));
  process.stdout.write(
    message === null
      ? "Schema floor: ordinary release.\n"
      : `::warning title=Schema floor raise::${message}\n`,
  );
}

if (import.meta.main) main(process.argv.slice(2));
