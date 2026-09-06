import assert from "node:assert/strict";
import test from "node:test";

import {
  hostCanBeProbed,
  type DockerHostInspection,
} from "./local-docker-host.js";

const endpoint = "unix:///var/run/docker.sock";

function fixture() {
  const files = new Map([
    ["/var/run/docker.pid", "42\n"],
    [
      "/proc/net/unix",
      "Num RefCount Protocol Flags Type St Inode Path\n0000: 00000002 00000000 00010000 0001 01 777 /run/docker.sock\n",
    ],
  ]);
  const links = new Map([
    ["/proc/42/exe", "/usr/bin/dockerd"],
    ["/proc/42/fd/3", "socket:[777]"],
    ...["net", "mnt", "pid"].flatMap(
      (name) =>
        [
          [`/proc/self/ns/${name}`, `${name}:[100]`],
          [`/proc/42/ns/${name}`, `${name}:[100]`],
        ] as const,
    ),
  ]);
  const requireValue = (values: Map<string, string>, key: string): string => {
    const value = values.get(key);
    if (value === undefined) throw new Error("unreadable synthetic file");
    return value;
  };
  const inspection: DockerHostInspection = {
    platform: "linux",
    release: "6.8.0",
    exists: (file) => file === "/.dockerenv",
    read: (file) => requireValue(files, file),
    list: () => ["0", "3", "4"],
    link: (file) => requireValue(links, file),
    realpath: (file) => file.replace(/^\/var\/run\//u, "/run/"),
  };
  return { files, links, inspection };
}

test("accepts a nested daemon only when it owns the socket in the caller namespaces", () => {
  assert.equal(hostCanBeProbed(endpoint, fixture().inspection), true);
  assert.equal(
    hostCanBeProbed(endpoint, {
      ...fixture().inspection,
      exists: (file) => file === "/run/.containerenv",
    }),
    true,
  );
});

test("preserves native host support without reading Linux process files", () => {
  for (const platform of ["linux", "darwin", "win32"] as const) {
    assert.equal(
      hostCanBeProbed(endpoint, {
        ...fixture().inspection,
        platform,
        exists: () => false,
        read: () => {
          throw new Error("must not inspect proc");
        },
      }),
      true,
    );
  }
});

test("refuses mounted host sockets with different namespaces", () => {
  for (const namespace of ["net", "mnt", "pid"]) {
    const { links, inspection } = fixture();
    links.set(`/proc/42/ns/${namespace}`, `${namespace}:[200]`);
    assert.equal(hostCanBeProbed(endpoint, inspection), false);
  }
});

test("refuses unrelated daemons, non-listening sockets, stale pid files and missing evidence", () => {
  const changes = [
    { file: "/var/run/docker.pid", value: "../42" },
    { file: "/var/run/docker.pid", value: "0" },
    {
      file: "/proc/net/unix",
      value: "0000: 00000002 00000000 00000000 0001 01 777 /run/docker.sock\n",
    },
    {
      file: "/proc/net/unix",
      value: "0000: 00000002 00000000 00010000 0001 01 888 /run/docker.sock\n",
    },
    {
      file: "/proc/net/unix",
      value: "0000: 00000002 00000000 00010000 0001 01 777 /run/other.sock\n",
    },
  ];
  for (const { file, value } of changes) {
    const { files, inspection } = fixture();
    files.set(file, value);
    assert.equal(hostCanBeProbed(endpoint, inspection), false);
  }
  for (const [file, value] of [
    ["/proc/42/exe", "/usr/bin/socat"],
    ["/proc/42/fd/3", "socket:[888]"],
    ["/proc/self/ns/net", ""],
  ] as const) {
    const { links, inspection } = fixture();
    links.set(file, value);
    assert.equal(hostCanBeProbed(endpoint, inspection), false);
  }
  const { files, inspection } = fixture();
  files.delete("/var/run/docker.pid");
  assert.equal(hostCanBeProbed(endpoint, inspection), false);
});

test("refuses a daemon restart during inspection", () => {
  const { inspection } = fixture();
  let reads = 0;
  assert.equal(
    hostCanBeProbed(endpoint, {
      ...inspection,
      read: (file) =>
        file === "/var/run/docker.pid"
          ? String(++reads === 1 ? 42 : 43)
          : inspection.read(file),
    }),
    false,
  );
});

test("does not turn container support into a remote Docker or WSL bypass", () => {
  for (const address of [
    "tcp://127.0.0.1:2375",
    "ssh://remote.invalid",
    "unix:///run/other.sock",
  ]) {
    assert.equal(hostCanBeProbed(address, fixture().inspection), false);
  }
  for (const release of ["6.6.87.2-microsoft-standard-WSL2", "wsl"]) {
    assert.equal(
      hostCanBeProbed(endpoint, { ...fixture().inspection, release }),
      false,
    );
  }
  assert.equal(
    hostCanBeProbed(endpoint, { ...fixture().inspection, platform: "darwin" }),
    false,
  );
});
