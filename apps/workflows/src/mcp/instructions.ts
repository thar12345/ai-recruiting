/**
 * What an assistant reads when it connects. It says what Provena is and what
 * the tools store, and it names no other service or connector, so it cannot
 * steer the model toward one. Product approves the wording before launch.
 */
export const mcpServerInstructions =
  "Provena is a hiring partner's service. This connection belongs to one Company and one person, who connected it so you can pass hiring context to Provena. Tools store only what you pass to them, and only for this connection's Company. Call provena_connection_status to see which Company and person this connection is, which kinds of source the client allowed, and whether a request is open.";

/** Bumped when the tool surface changes, not on every deploy. */
export const provenaMcpServerVersion = "1.0.0";
