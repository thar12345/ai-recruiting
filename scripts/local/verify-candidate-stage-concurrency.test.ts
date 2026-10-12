import assert from "node:assert/strict";
import test from "node:test";

import { parseCandidateStageConcurrencyArguments } from "./verify-candidate-stage-concurrency.ts";

test("requires both the local port and the disposable-local acknowledgement", () => {
  assert.equal(
    parseCandidateStageConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseCandidateStageConcurrencyArguments([
      "--confirm-disposable-local",
      "--database-port=54322",
    ]),
    true,
  );
  assert.equal(parseCandidateStageConcurrencyArguments([]), false);
  assert.equal(
    parseCandidateStageConcurrencyArguments(["--confirm-disposable-local"]),
    false,
  );
  assert.equal(
    parseCandidateStageConcurrencyArguments([
      "--database-port=54323",
      "--confirm-disposable-local",
    ]),
    false,
  );
  assert.equal(
    parseCandidateStageConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
      "--extra",
    ]),
    false,
  );
});
