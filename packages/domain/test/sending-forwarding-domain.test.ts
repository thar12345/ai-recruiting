import { describe, expect, it } from "vitest";

import { normalizeSendingForwardingDomain } from "../src/index.js";

describe("normalizeSendingForwardingDomain", () => {
  it.each([
    [" Client.Example ", "client.example"],
    ["https://www.client.example/", "www.client.example"],
    ["http://client.example", "client.example"],
    ["jobs.client.example", "jobs.client.example"],
  ])("normalizes %s into a provider hostname", (value, expected) => {
    expect(normalizeSendingForwardingDomain(value)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    " ",
    "localhost",
    "foo.localhost",
    "127.0.0.1",
    "https://127.0.0.1",
    "https://[::1]",
    "https://user:pass@client.example",
    "https://client.example:443",
    "https://client.example/careers",
    "client.example/careers",
    "https://client.example/?ref=x",
    "https://client.example/#jobs",
    "https://client.example?",
    "ftp://client.example",
    "//client.example",
    "client.example\\path",
    "client\n.example",
    "client.example.",
    "client..example",
    "-client.example",
    "client-.example",
    "client",
    "éxample.com",
    `${"x".repeat(64)}.example`,
    `${"x".repeat(2_049)}.example`,
  ])("refuses unsafe or unrepresentable target %s", (value) => {
    expect(normalizeSendingForwardingDomain(value)).toBeNull();
  });
});
