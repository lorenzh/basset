import {
  checkTree,
  projectTree,
  restoreTree,
  verifyStore,
  type ProjectTree,
} from "./tree.ts";
import { localPdf } from "../../live/pdf.ts";
import { randomBytes } from "node:crypto";
import {
  candidate,
  plainPng,
  inspectResources,
  type LocalSources,
  type SourceCapture,
  type Omission,
  type AssetCheck,
} from "../../live/source-policy.ts";
import {
  rmSync,
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep, isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { parseJson } from "../validate.ts";
import type { TurnObservation } from "../types.ts";
import { checkDirectory, saveDocument } from "../../project-files.ts";
import { digest, snapshot, exportPath } from "../../live/files.ts";
import { requireCheck } from "../../checks/parse.ts";
import type { PlannedTest, Reporter, SuiteOptions } from "./api.ts";

export type Captured = NonNullable<TurnObservation["project"]>;
const hex = /^[a-f0-9]{64}$/;
const id = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/;
const permissions = { mode: 0o700 };
function outside(a: string, b: string) {
  function contains(from: string, to: string) {
    const rel = relative(from, to);
    return rel !== ".." && !rel.startsWith(".." + sep);
  }
  return !contains(a, b) && !contains(b, a);
}
function local() {
  requireCheck(
    process.platform === "linux" &&
      !process.env.CI &&
      !process.env.GITHUB_ACTIONS,
    "Private project files require a local Linux run",
  );
}
function safeParent(path: string) {
  checkDirectory(path);
  const st = lstatSync(path);
  requireCheck(
    st.isDirectory() && st.uid === process.getuid?.() && !(st.mode & 0o077),
    "Expected owner-only project directory",
  );
}

export function archiveDestination(
  options: SuiteOptions,
  root: string,
  out: string,
  reporters: Reporter[],
) {
  const archive = options.archivePdf;
  if (archive === undefined) return;
  requireCheck(
    options.privateExercise &&
      options.projectOut &&
      isAbsolute(archive) &&
      outside(resolve(options.projectOut), resolve(archive)),
    "PDF quarantine needs a separate absolute directory",
  );
  try {
    safeParent(dirname(archive));
    return privateOutput(
      { ...options, projectOut: archive },
      root,
      out,
      reporters,
      true,
    );
  } catch {
    throw Error(
      "Choose a new PDF quarantine outside Git, the suite and all outputs, under a private parent directory.",
    );
  }
}
/** Refuse accidental publication before any subject is started. */
export function privateOutput(
  options: SuiteOptions,
  root: string,
  out: string,
  reporters: Reporter[],
  capture: boolean,
  review?: string,
) {
  if (!capture && !review) {
    if (options.projectOut !== undefined)
      throw Error("--project-out needs a selected captureProject scenario");
    return;
  }
  local();
  if (
    options.trustReporters ||
    reporters.some((r) => typeof r !== "string" || r === "github") ||
    options.snapshot ||
    options.saveSnapshot ||
    options.mode === "incremental"
  )
    throw Error("Private projects do not support CI, plugins or snapshots");
  const path = review ?? options.projectOut;
  if (!path) {
    if (options.live || path === "")
      throw Error("Live project capture needs --project-out NEWDIR");
    return;
  }
  const folder = checkDirectory(path);
  requireCheck(
    outside(root, folder) && outside(out, folder),
    "Keep project files outside the suite and reports",
  );
  if (review) return;
  for (let p = dirname(folder); ; p = dirname(p)) {
    requireCheck(
      !lstatSync(join(p, ".git"), { throwIfNoEntry: false }),
      "Keep project files outside Git worktrees",
    );
    if (dirname(p) === p) break;
  }
  requireCheck(
    !lstatSync(folder, { throwIfNoEntry: false }),
    "Use a new private project directory",
  );
  return options.live ? folder : undefined;
}

/** All selected destinations and permissions must pass before any mkdir. */
export function createPrivateOutput(folder?: string) {
  if (!folder) return;
  mkdirSync(dirname(folder), { ...permissions, recursive: true });
  mkdirSync(folder, permissions);
  safeParent(folder);
}
function entries(files: Captured["files"]) {
  const paths = Object.keys(files).sort();
  requireCheck(
    paths.length <= 512 && paths.every(exportPath),
    "Invalid private project paths",
  );
  return paths.map((path) => ({
    path,
    bytes: Buffer.byteLength(files[path]),
    sha256: digest(files[path]),
  }));
}
type Origin = Pick<PlannedTest, "id" | "attempt" | "profile" | "variant">;
interface Manifest extends Origin {
  version: 1;
  private?: Extra;
  tree?: ProjectTree;
  omitted?: Omission[];
  resources?: AssetCheck;
  runId: string;
  milestone: string;
  session: string;
  turn: number;
  workspace: string;
  binding: string;
  excluded: Captured["excluded"];
  files: ReturnType<typeof entries>;
}
/** Owner-only recovery bytes, never a trusted manifest or a review input.
 * A late session gap or abrupt termination leaves these explicitly unbound. */
export function saveCheckpoint(
  folder: string,
  milestone: string,
  project: Captured,
) {
  safeParent(folder);
  requireCheck(
    id.test(milestone) && project.local,
    "Expected private exercise",
  );
  const path = join(folder, ".unbound-" + milestone);
  atomic(path, (stage) => {
    const { files, omitted, resources, tree } = storeSources(stage, project);
    saveDocument(join(stage, "unbound.json"), {
      status: "unbound",
      tree,
      files,
      omitted,
      resources,
      excluded: project.excluded,
    });
  });
  return () => {
    safeParent(folder);
    safeParent(path);
    rmSync(path, { recursive: true });
  };
}
export function saveProject(
  folder: string,
  origin: Origin,
  runId: string,
  binding: string,
  session: string,
  milestone: string,
  turn: TurnObservation,
) {
  const { id: test, profile, variant, attempt } = origin;
  const project = turn.project;
  const workspace = turn.evidence
    .find((s) => /^after-[a-f0-9]{64}$/.test(s))
    ?.slice(6);
  requireCheck(
    project &&
      workspace &&
      profile &&
      [test, profile, variant, milestone].every((s) => id.test(s)) &&
      turn.evidence.includes("session-" + session) &&
      turn.evidence.includes("turn-" + turn.turn),
    "Unbound project snapshot",
  );
  const originData = {
    version: 1 as const,
    runId,
    id: test,
    profile,
    variant,
    attempt,
    milestone,
    session,
    turn: turn.turn,
    workspace,
    binding,
    excluded: Object.fromEntries(Object.entries(project.excluded).sort()),
  };
  safeParent(folder);
  const parent = checkDirectory(
    join(folder, test, profile, variant, String(attempt)),
  );
  mkdirSync(parent, { ...permissions, recursive: true });
  safeParent(parent);
  const final = join(parent, milestone);
  requireCheck(
    !lstatSync(final, { throwIfNoEntry: false }),
    "Duplicate project milestone",
  );
  // No material is reread from a live workspace. Only sealed, observed bytes
  // are copied and a milestone becomes visible in one rename.
  let sha = "";
  atomic(final, (stage) => {
    const manifest: Manifest = {
      ...originData,
      ...storeSources(stage, project),
    };
    sha = saveDocument(join(stage, "manifest.json"), manifest);
  });
  return sha;
}

function readBound(path: string, sha: string) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const st = fstatSync(fd);
    requireCheck(
      st.isFile() &&
        st.nlink === 1 &&
        st.size <= 2 * 1024 * 1024 &&
        st.uid === process.getuid?.() &&
        !(st.mode & 0o077),
      "Unsafe project manifest",
    );
    const data = readFileSync(fd);
    requireCheck(digest(data) === sha, "Unapproved project manifest");
    return parseJson(data, "project manifest").value as Manifest;
  } finally {
    closeSync(fd);
  }
}

export function readProject(
  path: string,
  sha: string,
  approvals: string[] = [],
  mode: "review" | "local" = "review",
  indices?: string[],
) {
  local();
  requireCheck(
    typeof path === "string" && typeof sha === "string" && hex.test(sha),
    "Use --manifest FILE and --manifest-sha256 HASH from the original run",
  );
  const dir = checkDirectory(dirname(path));
  safeParent(dir);
  requireCheck(
    resolve(path) === join(dir, "manifest.json") &&
      ["files,manifest.json", "files,manifest.json,quarantine"].includes(
        readdirSync(dir).sort().join(),
      ),
    "Unexpected project directory",
  );
  const m = readBound(path, sha);
  requireCheck(
    m?.version === 1 &&
      !!m.private === readdirSync(dir).includes("quarantine") &&
      typeof m.profile === "string" &&
      [m.id, m.profile, m.variant, m.milestone].every(
        (s) => typeof s === "string" && id.test(s),
      ) &&
      /^[a-f0-9-]{36}$/.test(m.runId) &&
      [m.session, m.workspace, m.binding].every(
        (s) => typeof s === "string" && hex.test(s),
      ) &&
      Number.isSafeInteger(m.attempt) &&
      m.attempt >= 1 &&
      m.attempt <= 100 &&
      Number.isSafeInteger(m.turn) &&
      m.turn >= 1 &&
      m.turn <= 24 &&
      m.excluded &&
      typeof m.excluded === "object" &&
      !Array.isArray(m.excluded) &&
      Object.entries(m.excluded).every(
        ([key, v]) =>
          /^(?:path|reserved|type|size|registration|binary|sensitive)$/.test(
            key,
          ) &&
          Number.isSafeInteger(v) &&
          v >= 0 &&
          v <= 512,
      ),
    "Invalid project manifest",
  );
  return {
    dir,
    sha,
    manifest: m,
    ...readSources(dir, m, approvals, mode, indices, sha),
  };
}
export type Submission = ReturnType<typeof readProject>;
type Extra = {
  exercise?: true;
  nonce: string;
  sources: {
    path: string;
    bytes: number;
    sha256: string;
    localApproval: string;
    reviewApproval?: string;
    eligibility: "test" | "label" | "reference";
  }[];
  images: { path: string; bytes: number; sha256: string }[];
  pdfs?: {
    path: string;
    bytes: number;
    sha256: string;
    localApproval: string;
  }[];
};
function describe(extra: LocalSources, nonce: string): Extra {
  requireCheck(hex.test(nonce), "Invalid private source nonce");
  const sources = entries(extra.pending).map((f) => {
    const eligibility = candidate(
      f.path,
      extra.pending[f.path],
      extra.exercise,
    );
    requireCheck(eligibility, "Forbidden source");
    const approval = (purpose: string) =>
      digest(JSON.stringify([purpose, nonce, f.path, f.sha256]));
    return {
      ...f,
      localApproval: approval(
        eligibility === "reference"
          ? "exercise-local-only-v1"
          : "materialize-project",
      ),
      ...(eligibility === "label"
        ? { reviewApproval: approval("review-project") }
        : {}),
      eligibility,
    };
  });
  const images = Object.keys(extra.images)
    .sort()
    .map((path) => {
      const data = Buffer.from(extra.images[path]);
      requireCheck(
        exportPath(path) && /\.png$/i.test(path) && plainPng(data),
        "Forbidden image",
      );
      return { path, bytes: data.length, sha256: digest(data) };
    });
  const pdfs = Object.keys(extra.pdfs ?? {})
    .sort()
    .map((path) => {
      const data = Buffer.from(extra.pdfs![path]);
      requireCheck(
        exportPath(path) && /\.pdf$/i.test(path) && localPdf(data),
        "Forbidden PDF",
      );
      const sha256 = digest(data);
      return {
        path,
        bytes: data.length,
        sha256,
        localApproval: digest(
          JSON.stringify(["materialize-pdf", nonce, path, sha256]),
        ),
      };
    });
  return {
    ...(extra.exercise ? { exercise: true as const } : {}),
    nonce,
    sources,
    images,
    ...(pdfs.length ? { pdfs } : {}),
  };
}
function writeFiles(
  folder: string,
  files: Record<string, string | Uint8Array>,
) {
  mkdirSync(folder, permissions);
  for (const [path, data] of Object.entries(files)) {
    requireCheck(exportPath(path), "Invalid project path");
    const target = join(folder, path);
    mkdirSync(dirname(target), { ...permissions, recursive: true });
    writeFileSync(target, data, { flag: "wx", mode: 0o600 });
  }
}
function atomic(final: string, write: (stage: string) => void) {
  requireCheck(
    !lstatSync(final, { throwIfNoEntry: false }),
    "Destination already exists",
  );
  const stage = mkdtempSync(join(dirname(final), ".partial-"));
  try {
    write(stage);
    requireCheck(
      !lstatSync(final, { throwIfNoEntry: false }),
      "Destination already exists",
    );
    renameSync(stage, final);
  } catch {
    rmSync(stage, { recursive: true, force: true });
    throw Error("Failed to seal project files");
  }
}
/** File-only functions are independently testable without simulating a session. */
export function storeSources(stage: string, project: SourceCapture) {
  const files = entries(project.files);
  const extra = project.local
    ? describe(project.local, randomBytes(32).toString("hex"))
    : undefined;
  requireCheck(files.length || extra?.sources.length, "No project sources");
  writeFiles(join(stage, "files"), project.files);
  if (project.local)
    writeFiles(join(stage, "quarantine"), {
      ...project.local.pending,
      ...project.local.images,
      ...project.local.pdfs,
    });
  if (extra?.exercise) {
    // Reopen both sealed stores and verify complete captured bytes and modes
    // while the exercise still exists. Do not materialize unapproved files.
    const a = snapshot(join(stage, "files"), [], {}, true);
    const b = snapshot(
      join(stage, "quarantine"),
      [],
      {},
      true,
      true,
      undefined,
      true,
    );
    verifyStore(a);
    verifyStore(b);
    const kept = b.project!.local!;
    requireCheck(
      !Object.keys(a.project!.excluded).length &&
        !Object.keys(b.project!.excluded).length &&
        !Object.keys(b.project!.files).length &&
        isDeepStrictEqual(files, entries(a.project!.files)) &&
        isDeepStrictEqual(extra, describe(kept, extra.nonce)),
      "Private capture verification failed",
    );
    checkTree(projectTree(project)!, {
      ...a.project!.files,
      ...kept.pending,
      ...kept.images,
      ...kept.pdfs,
    });
  }
  return {
    files,
    ...(extra ? { private: extra } : {}),
    ...(project.modes ? { tree: projectTree(project) } : {}),
    omitted: project.omitted ?? [],
    resources: inspectResources(project),
  };
}
export function readSources(
  dir: string,
  m: {
    files: ReturnType<typeof entries>;
    private?: Extra;
    tree?: ProjectTree;
    omitted?: Omission[];
    resources?: AssetCheck;
    excluded: Record<string, number>;
  },
  approvals: string[],
  mode: "review" | "local",
  indices?: string[],
  manifestSha?: string,
) {
  const folder = join(dir, "files");
  safeParent(folder);
  const ordinary = snapshot(folder, [], {}, true);
  if (m.tree) verifyStore(ordinary);
  const copy = ordinary.project!;
  requireCheck(
    !Object.keys(copy.excluded).length &&
      isDeepStrictEqual(m.files, entries(copy.files)),
    "Changed or unexpected project files",
  );
  requireCheck(
    approvals.every((a) => hex.test(a)) &&
      new Set(approvals).size === approvals.length,
    "Invalid or duplicate source approval",
  );
  const selected = new Set(approvals);
  const approved: string[] = [];
  const excluded = { ...m.excluded };
  const images: Record<string, Uint8Array> = Object.create(null);
  const pdfs: Record<string, Uint8Array> = Object.create(null);
  const full: SourceCapture = {
    files: copy.files,
    excluded,
    omitted: m.omitted,
  };
  if (m.private) {
    const held = join(dir, "quarantine");
    safeParent(held);
    const quarantine = snapshot(
      held,
      [],
      {},
      true,
      true,
      undefined,
      m.private.exercise,
    );
    if (m.tree) verifyStore(quarantine);
    const rechecked = quarantine.project!;
    const extra = rechecked.local!;
    requireCheck(
      !Object.keys(rechecked.files).length &&
        !Object.keys(rechecked.excluded).length &&
        isDeepStrictEqual(m.private, describe(extra, m.private.nonce)),
      "Changed or forbidden quarantined file",
    );
    for (const f of [
      ...m.private.sources,
      ...m.private.images,
      ...(m.private.pdfs ?? []),
    ])
      requireCheck(
        !Object.hasOwn(copy.files, f.path),
        "Duplicate project path",
      );
    for (const f of m.private.sources) {
      const approval = mode === "review" ? f.reviewApproval : f.localApproval;
      if (approval && selected.delete(approval)) {
        if (mode === "review")
          requireCheck(
            f.eligibility === "label",
            "Local test sources cannot be sent to a reviewer",
          );
        approved.push(f.path);
        copy.files[f.path] = extra.pending[f.path];
      } else {
        requireCheck(
          mode === "review",
          "Inspect and approve each pending source separately",
        );
        excluded.pending = (excluded.pending ?? 0) + 1;
      }
    }
    Object.assign(images, extra.images);
    if (mode === "review" && m.private.images.length)
      excluded.images = m.private.images.length;
    for (const f of m.private.pdfs ?? []) {
      if (mode === "local")
        requireCheck(
          selected.delete(f.localApproval),
          "Inspect and approve each local PDF separately",
        );
      else excluded.pdfs = (excluded.pdfs ?? 0) + 1;
    }
    Object.assign(pdfs, extra.pdfs);
    // Images and approved documents count for local integrity only, never in the role packet.
    full.local = { pending: extra.pending, images, pdfs };
    if (m.private.exercise)
      requireCheck(
        m.tree &&
          m.resources &&
          !m.omitted?.length &&
          !Object.values(m.excluded).some(Boolean),
        "Incomplete private exercise. Inspect omitted[].detail locally. No copy or review is allowed.",
      );
    if (m.tree)
      checkTree(m.tree, {
        ...copy.files,
        ...extra.pending,
        ...images,
        ...pdfs,
      });
  } else if (m.tree) checkTree(m.tree, copy.files);
  requireCheck(
    selected.size === 0,
    "Source approval does not match this manifest",
  );
  const check = inspectResources(full);
  requireCheck(
    !check.missing && !check.withheld && !check.unresolved,
    "Missing, withheld or unresolved project resources",
  );
  if (m.resources)
    requireCheck(
      isDeepStrictEqual(check, m.resources),
      "Project integrity check changed",
    );
  // The full project is valid. An ordinary review must also be coherent
  // without any source the user did not explicitly approve for that role.
  if (mode === "review" && !indices && full.local && excluded.pending) {
    const visible = inspectResources({
      ...full,
      local: { ...full.local, pending: {} },
    });
    requireCheck(
      !visible.missing && !visible.withheld && !visible.unresolved,
      "Missing, withheld or unresolved project resources in the approved selection",
    );
  }
  let selection:
    { sha256: string; included: number; excluded: number } | undefined;
  if (indices) {
    requireCheck(
      mode === "review" &&
        !!manifestSha &&
        hex.test(manifestSha) &&
        indices.length > 0 &&
        indices.length <= m.files.length &&
        new Set(indices).size === indices.length &&
        indices.every(
          (n) => /^[1-9][0-9]{0,2}$/.test(n) && Number(n) <= m.files.length,
        ),
      "Use each --review-file index once, from 1 through manifest.files.length",
    );
    const numbers = indices.map(Number).sort((a, b) => a - b);
    const keep = new Set(numbers.map((n) => m.files[n - 1].path));
    for (const f of m.files) if (!keep.has(f.path)) delete copy.files[f.path];
    const skipped = m.files.length - numbers.length;
    requireCheck(
      skipped > 0 || !!excluded.pending,
      "Choose a strict subset or omit --review-file",
    );
    excluded.withheldForReview = skipped;
    const sha256 = digest(
      JSON.stringify([
        "project-review-subset-v1",
        manifestSha,
        numbers,
        [...approvals].sort(),
        entries(copy.files),
      ]),
    );
    selection = {
      sha256,
      included: Object.keys(copy.files).length,
      excluded: Object.values(excluded).reduce((a, b) => a + b, 0),
    };
  }
  return {
    files: copy.files,
    excluded,
    approved,
    selection,
    ...(mode === "local" ? { images, pdfs } : {}),
  };
}

export function materialize(
  path: string,
  sha: string,
  approvals: string[],
  out: string,
) {
  const result = readProject(path, sha, approvals, "local");
  const dest = checkDirectory(out);
  requireCheck(
    out && outside(dest, result.dir),
    "Use a separate new private output directory",
  );
  for (let p = dirname(dest); ; p = dirname(p)) {
    requireCheck(
      !lstatSync(join(p, ".git"), { throwIfNoEntry: false }),
      "Keep project files outside Git worktrees",
    );
    if (dirname(p) === p) break;
  }
  const parent = checkDirectory(dirname(dest));
  requireCheck(
    lstatSync(parent).isDirectory(),
    "Private output parent is missing",
  );
  const contents = { ...result.files, ...result.images, ...result.pdfs };
  atomic(dest, (stage) => restoreTree(stage, contents, result.manifest.tree));
  return Object.keys(contents).length;
}
