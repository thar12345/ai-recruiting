import type { McpTool } from "./contract";
import { connectionStatusTool } from "./tools/connection-status";
import { finishRequestTool } from "./tools/finish-request";
import { startSyncTool } from "./tools/start-sync";
import { submitContextTool } from "./tools/submit-context";

/** Every tool the connector serves. A new tool is added here and nowhere else. */
export const mcpToolCatalogue: readonly McpTool[] = Object.freeze([
  startSyncTool,
  submitContextTool,
  finishRequestTool,
  connectionStatusTool,
]);
