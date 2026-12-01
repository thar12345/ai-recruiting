import { contextItemPartMaximumCharacters } from "@provena/domain";

/**
 * The words a person sends their assistant to run a sync. The same text is the connector's server
 * prompt and the copyable block on the invite page, so a person who never sees the server prompt
 * in their chat still has it. It is the client's own request to their assistant, which is why it
 * may name the client's sources; no tool description or server instruction may do so.
 */
export const mcpSyncPromptName = "sync_context_with_provena" as const;
export const mcpSyncPromptTitle = "Sync context with Provena" as const;
export const mcpSyncPromptDescription =
  "Read the asks Provena has open for this connection, send what answers them, and report a result for each ask.";

const partLimit = contextItemPartMaximumCharacters.toLocaleString("en-US");

export const mcpSyncPromptText = [
  "Sync context with Provena.",
  "1. Call provena_start_sync and pass the kinds of source you can reach in this chat.",
  "2. For each open ask, look only in the sources I allowed Provena to ask about, using the apps I have connected here, for material that answers it. Do not look anywhere else and do not send anything no ask covers, unless I tell you to.",
  "3. Send each item with provena_submit_context exactly as written, word for word. Never summarise, shorten or rewrite it. Give its kind, source group, where it came from (for example the channel, folder or file), its title, and its link and date when you have them. Include the ask id, and the Role reference for a role ask.",
  `4. Split anything longer than ${partLimit} characters into consecutive parts of at most ${partLimit} characters and send each part with the same item key, its part number and the number of parts.`,
  "5. Use a new idempotency key for every new call and the same key when you retry one.",
  "6. When a request is done, call provena_finish_request with found, nothing_found, source_unavailable or declined for each of its asks.",
  "7. Then tell me briefly what you sent and what you could not reach.",
].join(" ");
