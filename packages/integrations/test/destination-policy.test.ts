import { describe, expect, it } from "vitest";

import {
  addressesMatch,
  isPublicAddress,
} from "../src/jd-extraction/destination-policy.js";

describe("jd/private-or-reserved-address-v1 destination policy", () => {
  it.each([
    ["0.0.0.0", 4],
    ["10.10.0.1", 4],
    ["100.64.0.1", 4],
    ["127.0.0.1", 4],
    ["169.254.169.254", 4],
    ["172.31.255.255", 4],
    ["192.0.0.1", 4],
    ["192.0.2.1", 4],
    ["192.168.1.1", 4],
    ["198.18.0.1", 4],
    ["198.51.100.1", 4],
    ["203.0.113.1", 4],
    ["224.0.0.1", 4],
    ["255.255.255.255", 4],
    ["::", 6],
    ["::1", 6],
    ["::8.8.8.8", 6],
    ["::ffff:10.0.0.1", 6],
    ["64:ff9b::1", 6],
    ["100::1", 6],
    ["2001:db8::1", 6],
    ["2002::1", 6],
    ["3fff::1", 6],
    ["4000::1", 6],
    ["fc00::1", 6],
    ["fe80::1", 6],
    ["fec0::1", 6],
    ["ff02::1", 6],
  ] as const)("rejects non-public address %s", (address, family) => {
    expect(isPublicAddress({ address, family })).toBe(false);
  });

  it.each([
    ["1.1.1.1", 4],
    ["8.8.8.8", 4],
    ["2606:4700:4700::1111", 6],
    ["2001:4860:4860::8888", 6],
  ] as const)("accepts globally routable address %s", (address, family) => {
    expect(isPublicAddress({ address, family })).toBe(true);
  });

  it("rejects malformed addresses and family mismatches", () => {
    expect(isPublicAddress({ address: "not-an-address", family: 4 })).toBe(
      false,
    );
    expect(isPublicAddress({ address: "8.8.8.8", family: 6 })).toBe(false);
    expect(isPublicAddress({ address: "fe80::1%en0", family: 6 })).toBe(false);
  });

  it("compares the connected socket with the pinned address", () => {
    expect(addressesMatch({ address: "8.8.8.8", family: 4 }, "8.8.8.8")).toBe(
      true,
    );
    expect(
      addressesMatch(
        { address: "2001:4860:4860::8888", family: 6 },
        "2001:4860:4860:0:0:0:0:8888",
      ),
    ).toBe(true);
    expect(addressesMatch({ address: "8.8.8.8", family: 4 }, "127.0.0.1")).toBe(
      false,
    );
  });
});
