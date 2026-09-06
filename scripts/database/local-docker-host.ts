import {
  existsSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import { platform, release } from "node:os";
import path from "node:path";

export interface DockerHostInspection {
  readonly platform: NodeJS.Platform;
  readonly release: string;
  readonly exists: (file: string) => boolean;
  readonly read: (file: string) => string;
  readonly list: (directory: string) => readonly string[];
  readonly link: (file: string) => string;
  readonly realpath: (file: string) => string;
}

const systemInspection: DockerHostInspection = {
  platform: platform(),
  release: release(),
  exists: existsSync,
  read: (file) => readFileSync(file, "utf8"),
  list: readdirSync,
  link: readlinkSync,
  realpath: realpathSync,
};

function containerDaemonSharesHost(
  endpoint: string,
  inspection: DockerHostInspection,
): boolean {
  if (!endpoint.startsWith("unix:///")) return false;
  const socket = inspection.realpath(endpoint.slice("unix://".length));
  const pid = inspection.read("/var/run/docker.pid").trim();
  if (!/^[1-9][0-9]{0,9}$/u.test(pid)) return false;
  const daemon = `/proc/${pid}`;
  if (path.posix.basename(inspection.link(`${daemon}/exe`)) !== "dockerd") {
    return false;
  }

  // Port probes and bind mounts must refer to the daemon's host, not a host
  // socket mounted into a container with a different view of localhost/files.
  for (const namespace of ["net", "mnt", "pid"]) {
    const caller = inspection.link(`/proc/self/ns/${namespace}`);
    if (
      !new RegExp(`^${namespace}:\\[[0-9]+\\]$`, "u").test(caller) ||
      caller !== inspection.link(`${daemon}/ns/${namespace}`)
    ) {
      return false;
    }
  }

  const inodes = new Set<string>();
  const sockets = inspection.read("/proc/net/unix");
  if (sockets.length > 1_048_576) return false;
  for (const line of sockets.split("\n")) {
    const match =
      /^\S+\s+\S+\s+00000000\s+00010000\s+0001\s+01\s+([0-9]+)\s+(\/[^\r\n]+)$/u.exec(
        line,
      );
    if (match?.[1] === undefined || match[2] === undefined) continue;
    try {
      if (inspection.realpath(match[2]) === socket) inodes.add(match[1]);
    } catch {
      // Unrelated sockets can disappear while reading the kernel table.
    }
  }
  if (inodes.size !== 1) return false;
  const descriptors = inspection.list(`${daemon}/fd`);
  if (descriptors.length > 65_536) return false;
  const ownsSocket = descriptors.some((descriptor) => {
    if (!/^[0-9]+$/u.test(descriptor)) return false;
    try {
      const target = inspection.link(`${daemon}/fd/${descriptor}`);
      return [...inodes].some((inode) => target === `socket:[${inode}]`);
    } catch {
      return false;
    }
  });
  return ownsSocket && inspection.read("/var/run/docker.pid").trim() === pid;
}

export function hostCanBeProbed(
  endpoint: string,
  inspection: DockerHostInspection = systemInspection,
): boolean {
  try {
    const kernel = inspection.release.toLowerCase();
    if (kernel.includes("microsoft") || kernel.includes("wsl")) return false;
    const container =
      inspection.exists("/.dockerenv") ||
      inspection.exists("/run/.containerenv");
    if (!container) return true;
    return (
      inspection.platform === "linux" &&
      containerDaemonSharesHost(endpoint, inspection)
    );
  } catch {
    return false;
  }
}
