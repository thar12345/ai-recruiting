import assert from "node:assert/strict";
import test from "node:test";
import { parseLinkedInTriageReplyConcurrencyArguments } from "./verify-linkedin-triage-reply-concurrency.ts";

test("LinkedIn Triage reply concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInTriageReplyConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  for (const arguments_ of [
    [],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    ["--database-port=54322", "--database-port=54322"],
    ["--database-port=54322", "--confirm-disposable-local", "--extra"],
  ]) {
    assert.equal(
      parseLinkedInTriageReplyConcurrencyArguments(arguments_),
      false,
    );
  }
});
