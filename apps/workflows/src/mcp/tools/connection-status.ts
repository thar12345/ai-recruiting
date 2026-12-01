import { loadClientConnectionStatus } from "@provena/application";
import { clientContextSourceGroups } from "@provena/domain";
import { z } from "zod";

import { defineMcpTool } from "../runner";

/**
 * Who this connection is. It names no Company and no connection: the answer is
 * always about the one the access token belongs to, and it stores nothing.
 */
export const connectionStatusTool = defineMcpTool({
  name: "provena_connection_status",
  title: "Provena connection status",
  description:
    "Read which Company and which person this connection is, which kinds of source the client allowed Provena to ask about, and whether a request is open. It takes no input and stores nothing you send.",
  input: z.strictObject({}),
  output: z.strictObject({
    companyName: z.string().min(1),
    connectedPerson: z.string().min(1),
    allowedSourceGroups: z.array(z.enum(clientContextSourceGroups)),
    openRequest: z.boolean(),
  }),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  run: async (ctx) => {
    const status = await loadClientConnectionStatus(ctx.ports, ctx.scope);
    if (status.outcome === "not_found") return { ok: false, code: "not_found" };
    if (status.outcome !== "loaded") {
      throw new Error("The connection status could not be read.");
    }
    return {
      ok: true,
      data: {
        companyName: status.companyName,
        connectedPerson: status.contactName,
        allowedSourceGroups: [...status.sourceGroups],
        openRequest: status.openRequest,
      },
    };
  },
});
