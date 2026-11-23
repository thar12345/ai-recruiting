import { LinkedInControlInventoryIncompleteError } from "@provena/application";
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Only the controlled PostgreSQL condition identifies incomplete inventory.
 * Driver details and messages never cross the application boundary. */
export function isLinkedInControlInventoryIncomplete(error: unknown): boolean {
  if (error instanceof LinkedInControlInventoryIncompleteError) return true;
  if (!record(error)) return false;
  if (error.code === "P0617") return true;
  if (error.code !== "P2010" || !record(error.meta)) return false;
  if (error.meta.code === "P0617") return true;
  const adapter = error.meta.driverAdapterError;
  return (
    record(adapter) &&
    record(adapter.cause) &&
    adapter.cause.originalCode === "P0617"
  );
}
export function rethrowLinkedInControlInventoryIncomplete(
  error: unknown,
): void {
  if (isLinkedInControlInventoryIncomplete(error))
    throw new LinkedInControlInventoryIncompleteError();
}
