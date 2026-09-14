import assert from "node:assert/strict";
import test from "node:test";

import {
  candidates,
  company,
  cplMember,
  fixtureId,
  pathTo,
  roleBrainItems,
  roleBrainSectionCoverage,
  sendingInboxes,
  sourceTypeFor,
  transcriptLines,
  type FixturePipelineState,
} from "./fixture.js";

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

test("fixture identifiers are canonical version 5 UUIDs", () => {
  for (const label of [
    cplMember.label,
    company.label,
    ...candidates.map((candidate) => `person:${candidate.slug}`),
  ]) {
    assert.match(fixtureId(label), canonicalUuidPattern);
  }
});

test("fixture identifiers are stable and distinct per label", () => {
  assert.equal(fixtureId("person:dana-fox"), fixtureId("person:dana-fox"));
  assert.notEqual(
    fixtureId("person:dana-fox"),
    fixtureId("person:alex-rivera"),
  );

  const ids = candidates.map((candidate) =>
    fixtureId(`person:${candidate.slug}`),
  );
  assert.equal(new Set(ids).size, ids.length);
});

test("candidate slugs and names are unique", () => {
  const slugs = candidates.map((candidate) => candidate.slug);
  const names = candidates.map((candidate) => candidate.name);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.equal(new Set(names).size, names.length);
  for (const slug of slugs) assert.match(slug, /^[a-z]+(?:-[a-z]+)*$/u);
});

test("the Ready pool is the batch the outreach work publishes from", () => {
  const readyPool = candidates.filter(
    (candidate) => candidate.finalState === "cpl_approved",
  );
  assert.ok(
    readyPool.length >= 30,
    `expected at least 30 approved candidates, found ${String(readyPool.length)}`,
  );
});

test("every pipeline state a candidate can rest in is represented", () => {
  const restingStates = new Set(
    candidates.map((candidate) => candidate.finalState),
  );
  const expected: readonly FixturePipelineState[] = [
    "client_approved",
    "client_passed",
    "cpl_approved",
    "cpl_rejected",
    "in_sequence",
    "interviewing",
    "introduced",
    "offer",
    "published",
    "replied",
    "scheduled",
    "submitted",
  ];
  for (const state of expected) {
    assert.ok(restingStates.has(state), `no candidate rests in ${state}`);
  }
});

test("every path starts at the first review decision and ends where it claims", () => {
  for (const candidate of candidates) {
    const path = pathTo(candidate.finalState);
    assert.ok(path.length > 0);
    assert.ok(path[0] === "cpl_approved" || path[0] === "cpl_rejected");
    assert.equal(path.at(-1), candidate.finalState);
    assert.equal(new Set(path).size, path.length);
  }
});

test("every state on every path names the source that produced it", () => {
  for (const candidate of candidates) {
    for (const state of pathTo(candidate.finalState)) {
      assert.match(sourceTypeFor(state), /^[a-z]+(?:_[a-z]+)*$/u);
    }
  }
});

test("states that record a negative judgement carry their reason", () => {
  for (const candidate of candidates) {
    const needsReason =
      candidate.finalState === "cpl_rejected" ||
      candidate.finalState === "client_passed";
    assert.equal(
      candidate.outcomeReason !== null,
      needsReason,
      `${candidate.name} reason does not match its outcome`,
    );
    if (needsReason) assert.notEqual(candidate.outcomeReason?.trim(), "");
  }
});

test("only candidates past publish carry an address, and one fails verification", () => {
  for (const candidate of candidates) {
    const preContact =
      candidate.finalState === "cpl_approved" ||
      candidate.finalState === "cpl_rejected";
    assert.equal(
      candidate.email === null,
      preContact,
      `${candidate.name} address does not match its state`,
    );
  }

  const unverified = candidates.filter(
    (candidate) => candidate.email !== null && !candidate.email.verified,
  );
  assert.equal(unverified.length, 1);
  assert.equal(unverified[0]?.finalState, "published");
});

test("addresses stay inside the reserved test domain", () => {
  for (const candidate of candidates) {
    if (candidate.email === null) continue;
    assert.ok(candidate.email.address.endsWith("@example.invalid"));
  }
  assert.ok(cplMember.email.endsWith("@example.invalid"));
});

test("the Role Brain includes the published compensation range", () => {
  assert.equal(roleBrainSectionCoverage.salary_band, "covered");
  assert.ok(
    roleBrainItems.some(
      (item) =>
        item.section === "salary_band" &&
        item.text === "$105K-$140K published range",
    ),
    "the published salary range is absent",
  );
  for (const [section, coverage] of Object.entries(roleBrainSectionCoverage)) {
    assert.equal(
      roleBrainItems.some((item) => item.section === section),
      coverage === "covered",
      `${section} coverage disagrees with the items present`,
    );
  }
});

test("every Brain item has a stable key and any evidence line exists", () => {
  const keys = roleBrainItems.map((item) => item.stableKey);
  assert.equal(new Set(keys).size, keys.length);
  for (const item of roleBrainItems) {
    if (item.evidenceLine === null) continue;
    assert.ok(item.evidenceLine >= 1);
    assert.ok(item.evidenceLine <= transcriptLines.length);
  }
});

test("every seeded mailbox is one person, and the Role holds at most three", () => {
  // The domain holds no more than three non-retired mailboxes, and the seed
  // writes them all at once, so exceeding the limit fails at commit rather than
  // at the row that broke it.
  assert.ok(sendingInboxes.length <= 3);

  const labels = sendingInboxes.map((inbox) => inbox.label);
  const localParts = sendingInboxes.map((inbox) => inbox.localPart);
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(new Set(localParts).size, localParts.length);

  for (const inbox of sendingInboxes) {
    assert.ok(inbox.warmupStartedDaysAgo > 0);
    assert.ok(inbox.healthScore >= 0 && inbox.healthScore <= 100);
    assert.match(inbox.localPart, /^[a-z0-9]+([._-][a-z0-9]+)*$/u);
    // Mail from mike@ signed "Sarah" is the failure the mailbox-owned identity
    // exists to prevent, so the four facts must name the same person.
    assert.equal(
      inbox.firstName.toLowerCase(),
      inbox.localPart.replaceAll(/[._-]/gu, " "),
      `${inbox.localPart} does not send as the person it is named for`,
    );
    assert.ok(inbox.lastName.trim() !== "");
    assert.ok(inbox.title.trim() !== "");
  }
});

test("seeded mailboxes cover both sides of the readiness gate", () => {
  // The thresholds the seeded policy row holds. Restated here because this
  // fixture is pure data: its job is to straddle them, which a reader cannot
  // check without knowing where they sit.
  const minimumHealthScore = 70;
  const minimumWarmupDays = 4;

  // Without both sides the warming state on the Outreach tab is only reachable
  // by waiting out the warm-up floor.
  assert.ok(
    sendingInboxes.some(
      (inbox) =>
        inbox.healthScore >= minimumHealthScore &&
        inbox.warmupStartedDaysAgo > minimumWarmupDays,
    ),
  );
  assert.ok(
    sendingInboxes.some(
      (inbox) =>
        inbox.healthScore < minimumHealthScore &&
        inbox.warmupStartedDaysAgo < minimumWarmupDays,
    ),
  );
});
