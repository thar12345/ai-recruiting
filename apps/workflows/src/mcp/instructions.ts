/**
 * What an assistant reads when it connects. It says what Provena is and what
 * the tools store, and it names no other service or connector, so it cannot
 * steer the model toward one. Product approves the wording before launch.
 */
export const mcpServerInstructions =
  "Provena is a hiring partner's service. This connection belongs to one Company and one person, who connected it so you can pass hiring context to Provena when they ask you to. provena_start_sync reads Provena's open asks, provena_submit_context stores one item or part exactly as you send it, provena_finish_request records what you found for each ask, and provena_connection_status says which Company and person this is. Tools store only what you pass to them, and only for this connection's Company.";

/** Bumped when the tool surface changes, not on every deploy. */
export const provenaMcpServerVersion = "1.1.0";
