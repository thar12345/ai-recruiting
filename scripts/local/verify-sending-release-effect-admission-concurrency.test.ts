import assert from "node:assert/strict";
import test from "node:test";

import {
  formatAdmissionConcurrencyFailure,
  parseAdmissionConcurrencyArguments,
} from "./verify-sending-release-effect-admission-concurrency.ts";

test("requires the sole disposable-local acknowledgement", () => {
  assert.equal(
    parseAdmissionConcurrencyArguments(["--confirm-disposable-local"]),
    54322,
  );
  assert.equal(
    parseAdmissionConcurrencyArguments([
      "--confirm-disposable-local",
      "--database-port=55441",
    ]),
    55441,
  );
  assert.equal(parseAdmissionConcurrencyArguments([]), null);
  assert.equal(
    parseAdmissionConcurrencyArguments(["--confirm-disposable-local", "extra"]),
    null,
  );
});

test("formats a bounded stage and sanitized diagnostic", () => {
  assert.match(
    formatAdmissionConcurrencyFailure(
      "revocation-first-blocking",
      new Error("private value"),
    ),
    /^SND-20B admission concurrency verification failed: stage=revocation-first-blocking cause=Error\.$/u,
  );
});
