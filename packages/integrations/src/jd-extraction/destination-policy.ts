import { BlockList, isIP } from "node:net";

import type { ResolvedAddress } from "./internal-types.ts";

const blockedIpv4Addresses = new BlockList();
const blockedIpv6Addresses = new BlockList();
const globallyRoutableIpv6Addresses = new BlockList();
globallyRoutableIpv6Addresses.addSubnet("2000::", 3, "ipv6");

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blockedIpv4Addresses.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["::", 96],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["2620:4f:8000::", 48],
  ["3fff::", 20],
  ["5f00::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blockedIpv6Addresses.addSubnet(network, prefix, "ipv6");
}

export function isPublicAddress(address: ResolvedAddress): boolean {
  if (address.address.includes("%")) return false;
  const detectedFamily = isIP(address.address);
  if (detectedFamily !== address.family) return false;

  return address.family === 4
    ? !blockedIpv4Addresses.check(address.address, "ipv4")
    : globallyRoutableIpv6Addresses.check(address.address, "ipv6") &&
        !blockedIpv6Addresses.check(address.address, "ipv6");
}

export function addressesMatch(
  expected: ResolvedAddress,
  connectedAddress: string,
): boolean {
  if (isIP(connectedAddress) !== expected.family) return false;

  const exactAddress = new BlockList();
  exactAddress.addAddress(
    expected.address,
    expected.family === 4 ? "ipv4" : "ipv6",
  );
  return exactAddress.check(
    connectedAddress,
    expected.family === 4 ? "ipv4" : "ipv6",
  );
}
