import assert from "node:assert/strict";
import test from "node:test";
import { verifyStagingTarInventory } from "./staging-maintenance-rehearse.js";

test("accepts fixed regular archive files and private directories", () => {
  verifyStagingTarInventory(
    "./\n./database/\n./database/full.dump\n./manifest.json\n",
    "drwx------ root\ndrwx------ database\n-rw------- dump\n-rw------- manifest\n",
  );
});
for (const [name, names, verbose] of [
  [
    "parent traversal",
    "./\n./database/../../outside\n./manifest.json",
    "d root\n- file\n- manifest",
  ],
  [
    "absolute path",
    "./\n/etc/passwd\n./manifest.json",
    "d root\n- file\n- manifest",
  ],
  [
    "symlink",
    "./\n./database/full.dump\n./manifest.json",
    "d root\nl link\n- manifest",
  ],
  [
    "hardlink",
    "./\n./database/full.dump\n./manifest.json",
    "d root\nh link\n- manifest",
  ],
  [
    "device",
    "./\n./database/full.dump\n./manifest.json",
    "d root\nb device\n- manifest",
  ],
  [
    "duplicate path",
    "./\n./manifest.json\n./manifest.json",
    "d root\n- file\n- file",
  ],
  ["missing manifest", "./\n./database/full.dump", "d root\n- file"],
  ["unlisted member type", "./\n./manifest.json", "d root\n- file\nl link"],
] as const)
  test(`refuses ${name} before plaintext extraction`, () =>
    assert.throws(() => verifyStagingTarInventory(names, verbose)));
