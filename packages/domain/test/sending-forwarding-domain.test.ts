import { describe, expect, it } from "vitest";

import {
  isSendingForwardingDomainSelfReference,
  normalizeSendingForwardingDomain,
} from "../src/index.js";

describe("normalizeSendingForwardingDomain", () => {
  it.each([
    [" Client.Example ", "client.example"],
    ["https://www.client.example/", "https://www.client.example/"],
    ["http://client.example", "http://client.example/"],
    ["jobs.client.example", "jobs.client.example"],
    [
      "https://Jobs.Example.test:8443/Careers?Team=Sales#Openings",
      "https://jobs.example.test:8443/Careers?Team=Sales#Openings",
    ],
    [
      "http://Jobs.Example.test:8080/Careers",
      "http://jobs.example.test:8080/Careers",
    ],
    [
      "jobs.example.test/Careers?Team=Sales#Openings",
      "https://jobs.example.test/Careers?Team=Sales#Openings",
    ],
    [
      "jobs.example.test:8080/Careers",
      "https://jobs.example.test:8080/Careers",
    ],
    [
      "jobs.example.test/jobs/team:Sales",
      "https://jobs.example.test/jobs/team:Sales",
    ],
    ["https://client.example:443/Careers", "https://client.example/Careers"],
    [
      "https://client.example/Jobs/../Careers",
      "https://client.example/Careers",
    ],
    ["https://client.example/café", "https://client.example/caf%C3%A9"],
    ["https://client.example?", "https://client.example/?"],
    [
      "https://company.example.test/Careers<>\"`{}^'?Team='Sales`{}^#Openings`{}^'",
      "https://company.example.test/Careers%3C%3E%22%60%7B%7D%5E'?Team=%27Sales`{}^#Openings%60{}^'",
    ],
  ])(
    "normalizes %s while preserving its website destination",
    (value, expected) => {
      expect(normalizeSendingForwardingDomain(value)).toBe(expected);
      expect(normalizeSendingForwardingDomain(expected)).toBe(expected);
    },
  );

  it.each([
    null,
    undefined,
    "",
    " ",
    "localhost",
    "foo.localhost",
    "127.0.0.1",
    "127.1",
    "2130706433",
    "0x7f000001",
    "https://127.0.0.1",
    "https://[::1]",
    "https://user:pass@client.example/Careers",
    "https://@client.example/",
    "https://client.example:65536/",
    "https://client.example:abc/",
    "https:///client.example",
    "https://",
    "http:client.example",
    "ftp://client.example",
    "javascript:alert(1)",
    "//client.example",
    "client.example\\path",
    "client\n.example",
    "https://client.example/Careers Page",
    "https://client.example/\t",
    "client.example.",
    "client..example",
    "-client.example",
    "client-.example",
    "client",
    `${"x".repeat(64)}.example`,
    `${"x".repeat(2_049)}.example`,
  ])("refuses unsafe or malformed target %s", (value) => {
    expect(normalizeSendingForwardingDomain(value)).toBeNull();
  });

  it("bounds the serialized destination as well as the pasted input", () => {
    expect(
      normalizeSendingForwardingDomain(
        `https://client.example/${"é".repeat(400)}`,
      ),
    ).toBeNull();
  });
});

describe("isSendingForwardingDomainSelfReference", () => {
  it.each([
    "Sending.Example.test",
    "https://sending.example.test/Careers?team=x#Openings",
    "http://sending.example.test:8080/Jobs",
    "sending.example.test/careers",
  ])("recognizes the purchased hostname in %s", (value) => {
    expect(
      isSendingForwardingDomainSelfReference(value, "sending.example.test"),
    ).toBe(true);
  });
  it.each([
    "https://jobs.example.test/careers",
    "https://sending.example.test.other.test/careers",
    "company.example.test",
    "invalid",
  ])("does not mistake %s for the purchased domain", (value) => {
    expect(
      isSendingForwardingDomainSelfReference(value, "sending.example.test"),
    ).toBe(false);
  });
});
