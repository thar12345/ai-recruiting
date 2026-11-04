import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  unavailableExaSourcingRunSearch,
  unavailableSourcingCompanyLookup,
} from "@provena/application";

import { createLocalExaSourcingPorts } from "./sourcing-local-tools.js";

const context = Object.freeze({
  correlationId: "synthetic-correlation",
  deadline: new Date("2026-10-31T00:00:00.000Z"),
});

test("without EXA_API_KEY both ports are the unavailable ones", async () => {
  const ports = await createLocalExaSourcingPorts(undefined);
  // The composition says so itself.
  assert.equal(ports.configured, false);
  assert.equal(ports.companyLookup, unavailableSourcingCompanyLookup);
  assert.equal(ports.peopleSearch, unavailableExaSourcingRunSearch);

  const lookup = await ports.companyLookup.lookup(
    { numResults: 5, query: "synthetic" },
    context,
  );
  assert.equal(lookup.outcome, "failed");
  assert.equal(
    lookup.outcome === "failed" ? lookup.errorCode : null,
    "provider_not_configured",
  );
  assert.equal(lookup.outcome === "failed" ? lookup.dispatched : null, false);

  const search = await ports.peopleSearch.search(
    { numResults: 10, query: "synthetic" },
    context,
  );
  assert.equal(search.outcome, "failed");
  assert.equal(
    search.outcome === "failed" ? search.errorCode : null,
    "provider_not_configured",
  );
  assert.equal(search.outcome === "failed" ? search.dispatched : null, false);
});

test("the module imports the Exa adapters only behind a key", () => {
  const source = readFileSync(
    new URL("./sourcing-local-tools.ts", import.meta.url),
    "utf8",
  );
  // `@provena/integrations/exa` is `server-only`: a static value import would
  // make this module unloadable under `tsx --test` and in preview mode.
  assert.doesNotMatch(
    source,
    /^import (?!type)[^;]*from "@provena\/integrations\/exa/mu,
  );
  assert.match(source, /import\("@provena\/integrations\/exa"\)/u);
  assert.doesNotMatch(source, /@provena\/integrations\/crust/u);
});
