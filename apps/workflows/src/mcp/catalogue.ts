import type { McpTool } from "./contract";
import { connectionStatusTool } from "./tools/connection-status";

/** Every tool the connector serves. A new tool is added here and nowhere else. */
export const mcpToolCatalogue: readonly McpTool[] = Object.freeze([
  connectionStatusTool,
]);
