import { readdirSync, readFileSync, readlinkSync } from "node:fs";

const names = ["pid", "mnt", "net", "ipc", "uts", "user", "cgroup"] as const;
type Namespace = (typeof names)[number];
const limitRows = {
  cpu: "Max cpu time",
  nofile: "Max open files",
  nproc: "Max processes",
  core: "Max core file size",
  data: "Max data size",
  fsize: "Max file size",
};
type Resource = keyof typeof limitRows;
type Limits = Record<Resource, number>;
export interface BoundaryReport {
  /** Instantaneous host-side check after binding and before the first prompt. */
  processes: number;
  limits: Limits;
  namespaces: Record<Namespace, "separate" | "shared" | "unknown">;
  capabilities: "none";
  noNewPrivileges: true;
}

function read(path: string) {
  return readFileSync(path, "utf8");
}

function fail(): never {
  throw Error("boundary-unverified");
}

function childIds(pid: number): Set<number> {
  const task = "/proc/" + pid + "/task";
  const result = new Set<number>();
  const threads = readdirSync(task);
  if (threads.length > 2048) fail();
  for (const id of threads) {
    try {
      // A child created by a worker thread does not show up under the
      // process leader. Inspect each thread, without reading command lines.
      const ids = read(task + "/" + id + "/children").trim();
      if (ids) for (const child of ids.split(/\s+/)) result.add(Number(child));
    } catch (error) {
      // A worker can retire between listing the task directory and reading it.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || +id === pid)
        throw error;
    }
  }
  return result;
}

function namespace(pid: number, kind: Namespace) {
  try {
    return readlinkSync("/proc/" + pid + "/ns/" + kind);
  } catch {
    return undefined;
  }
}

function value(status: string, key: string) {
  return (
    status
      .split("\n")
      .find((line) => line.startsWith(key + ":"))
      ?.slice(key.length + 1)
      .trim() ?? fail()
  );
}

function checkLimits(pid: number, report: Limits) {
  const lines = read("/proc/" + pid + "/limits").split("\n");
  for (const resource of Object.keys(limitRows) as Resource[]) {
    const row = limitRows[resource];
    const fields = lines
      .find((line) => line.startsWith(row + " "))
      ?.slice(row.length)
      .trim()
      .split(/\s+/);
    const soft = Number(fields?.[0]),
      hard = Number(fields?.[1]);
    if (
      !Number.isSafeInteger(hard) ||
      !Number.isSafeInteger(soft) ||
      soft < 0 ||
      hard < soft ||
      hard > report[resource]
    )
      fail();
  }
}

/** Check the bound processes themselves, separately from the launch options.
 * The outer bwrap monitor intentionally remains in the host namespaces.
 * Child namespaces may nest but must not match the host. A missing mandatory
 * namespace, an excessive limit or an unverified child blocks the prompt. */
export function verifyBoundary(
  monitor: number,
  seconds: number,
): BoundaryReport {
  if (
    process.platform !== "linux" ||
    !process.getuid?.() ||
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    !Number.isSafeInteger(monitor) ||
    monitor < 1
  )
    fail();
  const proof: BoundaryReport = {
    processes: 0,
    limits: {
      cpu: seconds + 5,
      nofile: 1024,
      nproc: 2048,
      core: 0,
      data: 4294967296,
      fsize: 33554432,
    },
    namespaces: {
      pid: "separate",
      mnt: "separate",
      net: "separate",
      ipc: "separate",
      uts: "separate",
      user: "separate",
      cgroup: "separate",
    },
    capabilities: "none",
    noNewPrivileges: true,
  };
  const host = new Map(names.map((key) => [key, namespace(process.pid, key)]));
  const checked = new Set<number>();
  function visit(pid: number, parent: number) {
    if (checked.has(pid) || checked.size >= 2048 || !(pid > 0)) fail();
    checked.add(pid);
    const status = read("/proc/" + pid + "/status");
    if (
      Number(value(status, "PPid")) !== parent ||
      value(status, "Uid")
        .split(/\s+/)
        .some((id) => +id !== process.getuid!()) ||
      !/^0+$/.test(value(status, "CapEff")) ||
      value(status, "NoNewPrivs") !== "1"
    )
      fail();
    checkLimits(pid, proof.limits);
    if (pid !== monitor) {
      proof.processes++;
      for (const key of names) {
        const outer = host.get(key),
          inner = namespace(pid, key);
        if (!outer || !inner) proof.namespaces[key] = "unknown";
        else if (outer === inner) proof.namespaces[key] = "shared";
        if (
          key !== "user" &&
          key !== "cgroup" &&
          proof.namespaces[key] !== "separate"
        )
          fail();
      }
    }
    for (const child of childIds(pid)) visit(child, pid);
  }
  visit(monitor, process.pid);
  if (proof.processes < 2) fail();
  return proof;
}
