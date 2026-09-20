import assert from "node:assert/strict";
import type { MigrationFile } from "./migration-contract.js";

function transactionControl(statement: string): string | null {
  let source = statement.trim();
  for (;;) {
    if (source.startsWith("--")) {
      const end = source.indexOf("\n");
      source = end < 0 ? "" : source.slice(end + 1).trimStart();
    } else if (source.startsWith("/*")) {
      let depth = 1;
      let i = 2;
      for (; i < source.length && depth > 0; i++) {
        if (source.slice(i, i + 2) === "/*") {
          depth++;
          i++;
        } else if (source.slice(i, i + 2) === "*/") {
          depth--;
          i++;
        }
      }
      assert.equal(depth, 0, "closed leading SQL comment required");
      source = source.slice(i).trimStart();
    } else break;
  }
  return (
    /^(begin|commit|rollback)(?:\s+(?:work|transaction))?$/i
      .exec(source)?.[1]
      ?.toLowerCase() ?? null
  );
}

/** Preserve checked migration statements inside one caller-owned transaction.
 * Removing only a balanced outer wrapper keeps SET LOCAL effective even when a
 * historical file relied on the migration runner to provide its transaction. */
export function migrationBodyStatements(
  migration: MigrationFile,
): readonly string[] {
  const statements = [...migration.statements];
  if (
    transactionControl(statements[0] ?? "") === "begin" &&
    transactionControl(statements.at(-1) ?? "") === "commit"
  ) {
    statements.shift();
    statements.pop();
  }
  assert.ok(
    !statements.some((statement) => transactionControl(statement) !== null),
    "one atomic migration required",
  );
  return Object.freeze(statements);
}
