import assert from "node:assert/strict";
import test from "node:test";

import { DatabaseError } from "pg";

import { describeCaughtDiagnostic } from "./cleanup-diagnostics.ts";
import {
  formatAuthorityConcurrencyFailure,
  parseAuthorityCommandResult,
  parseAuthorityConcurrencyArguments,
} from "./verify-sending-release-authority-concurrency.ts";

const id = "97000000-0000-4000-8000-000000000001";

test("requires the one explicit disposable-local acknowledgement", () => {
  assert.equal(
    parseAuthorityConcurrencyArguments(["--confirm-disposable-local"]),
    true,
  );
  assert.equal(parseAuthorityConcurrencyArguments([]), false);
  assert.equal(
    parseAuthorityConcurrencyArguments([
      "--confirm-disposable-local",
      "--database-port=54323",
    ]),
    false,
  );
});

test("parses only bounded command outcomes with the expected identifier", () => {
  assert.deepEqual(
    parseAuthorityCommandResult(
      { schemaVersion: 1, outcome: "authorized", authorizationId: id },
      "authorizationId",
      ["authorized"],
    ),
    { id, outcome: "authorized" },
  );
  assert.equal(
    parseAuthorityCommandResult(
      {
        schemaVersion: 1,
        outcome: "authorized",
        authorizationId: "private-database-value",
      },
      "authorizationId",
      ["authorized"],
    ),
    null,
  );
  assert.equal(
    parseAuthorityCommandResult(
      { schemaVersion: 1, outcome: "refused", authorizationId: id },
      "authorizationId",
      ["authorized"],
    ),
    null,
  );
});

test("failure diagnostics expose identifiers but never database content", () => {
  const refusal = new DatabaseError("private row and query text", 0, "error");
  Object.assign(refusal, {
    code: "40P01",
    constraint: "sending_release_authorizations_generation_key",
  });
  const line = formatAuthorityConcurrencyFailure(
    "authorization-blocking",
    describeCaughtDiagnostic(refusal),
  );
  assert.match(
    line,
    /stage=authorization-blocking cause=DatabaseError code:40P01/u,
  );
  assert.doesNotMatch(line, /private row|query text/u);
  assert.equal(
    formatAuthorityConcurrencyFailure(
      "revocation-verify",
      "forged=value private-data",
    ),
    "SND-20A authority concurrency verification failed: stage=revocation-verify cause=withheld.",
  );
});
