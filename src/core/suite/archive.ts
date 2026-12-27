import { createHash, randomBytes } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { archiveProfile } from "../../live/pdf-retention.ts";
import type { Omission } from "../../live/source-policy.ts";
import { checkDirectory } from "../../project-files.ts";
import { requireCheck } from "../../checks/parse.ts";

const purpose = "private-pdf-only-v1";
const hex = /^[0-9a-f]{64}$/;
const digest = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
interface RecordHeader {
  scope: string;
  nonce: string;
  turn: number;
  bytes: number;
  sha256: string;
}
function receipt(header: RecordHeader) {
  const { scope, nonce, turn, bytes, sha256 } = header;
  const confirmation = digest(
    JSON.stringify([purpose, scope, nonce, turn, bytes, sha256]),
  );
  return { purpose, scope, nonce, turn, bytes, sha256, confirmation };
}
function localOnly() {
  requireCheck(
    process.platform === "linux" &&
      !process.env.CI &&
      !process.env.GITHUB_ACTIONS,
    "Private PDF quarantine is local only",
  );
}
function checkVault(dir: string) {
  localOnly();
  requireCheck(
    isAbsolute(dir) && checkDirectory(dir) === dir,
    "Use an absolute private quarantine directory",
  );
  const st = lstatSync(dir);
  requireCheck(
    st.isDirectory() &&
      st.uid === process.getuid?.() &&
      (st.mode & 0o7777) === 0o700,
    "Private PDF directory permissions changed",
  );
  for (let d = dir; ; d = dirname(d)) {
    requireCheck(
      !lstatSync(join(d, ".git"), { throwIfNoEntry: false }),
      "Keep PDF quarantine outside Git",
    );
    if (dirname(d) === d) break;
  }
}
function secureBytes(path: string, max: number) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  try {
    const before = fstatSync(fd, { bigint: true });
    requireCheck(
      before.isFile() &&
        before.nlink === 1n &&
        before.uid === BigInt(process.getuid!()) &&
        (before.mode & 0o7777n) === 0o600n &&
        before.size <= BigInt(max),
      "Unsafe PDF record",
    );
    const bytes = readFileSync(fd);
    const after = fstatSync(fd, { bigint: true });
    requireCheck(
      before.ctimeNs === after.ctimeNs && BigInt(bytes.length) === before.size,
      "PDF record changed",
    );
    return bytes;
  } finally {
    closeSync(fd);
  }
}
function checkEntry(dir: string) {
  checkVault(dirname(dir));
  checkVault(dir);
  const items = readdirSync(dir).sort().join();
  const confirmed = items === "confirmed.json,payload.bin,receipt.json";
  requireCheck(
    confirmed || items === "payload.bin,receipt.json",
    "Unexpected PDF record",
  );
  const stored = secureBytes(join(dir, "receipt.json"), 4096);
  const parsed = JSON.parse(stored.toString("utf8"));
  const doc = receipt(parsed);
  requireCheck(
    typeof doc.scope === "string" &&
      hex.test(doc.scope) &&
      typeof doc.nonce === "string" &&
      hex.test(doc.nonce) &&
      basename(dir) === doc.nonce &&
      Number.isSafeInteger(doc.turn) &&
      doc.turn > 0 &&
      doc.turn <= 24 &&
      isDeepStrictEqual(doc, parsed) &&
      stored.equals(encode(doc)),
    "Unverified PDF receipt",
  );
  const data = secureBytes(join(dir, "payload.bin"), 262144);
  requireCheck(
    data.length === doc.bytes &&
      digest(data) === doc.sha256 &&
      archiveProfile(data) === null,
    "PDF integrity check failed",
  );
  if (confirmed)
    requireCheck(
      secureBytes(join(dir, "confirmed.json"), 4096).equals(
        encode({ confirmation: doc.confirmation }),
      ),
      "PDF confirmation changed",
    );
  return { doc, confirmed };
}
function encode(data: object) {
  return Buffer.from(JSON.stringify(data, null, 2) + "\n");
}
function exclusive(path: string, data: Buffer) {
  writeFileSync(path, data, { flag: "wx", mode: 0o600, flush: true });
  requireCheck(
    secureBytes(path, data.length).equals(data),
    "PDF storage check failed",
  );
}

/** No PDF byte, path or receipt is part of a TestResult or a review input.
 * A receipt confirms only the retained bytes, never project completeness.
 */
export function checkPdfEntry(dir: string, confirmation?: string) {
  try {
    const state = checkEntry(dir);
    if (confirmation === undefined) return state.confirmed;
    requireCheck(
      !state.confirmed && confirmation === state.doc.confirmation,
      "Invalid PDF confirmation",
    );
    exclusive(join(dir, "confirmed.json"), encode({ confirmation }));
    return checkEntry(dir).confirmed;
  } catch {
    throw Error(
      "PDF record unavailable, changed or already confirmed. Keep it private and inspect the original receipt.",
    );
  }
}

export type PendingPdf = { data: Buffer; omission: Omission };
export function quarantine(dir: string, scope: string) {
  checkVault(dir);
  requireCheck(
    hex.test(scope) && readdirSync(dir).length === 0,
    "Use a new empty PDF quarantine",
  );
  const seen = new Map<string, string>();
  let total = 0;
  return (turn: number, items: PendingPdf[]) => {
    for (const { data, omission } of items) {
      const failure = archiveProfile(data);
      if (failure) {
        omission.detail = failure;
        continue;
      }
      const sha256 = digest(data);
      const old = seen.get(sha256);
      if (old) {
        checkPdfEntry(old);
        omission.detail = "pdf-held-locally";
        continue;
      }
      if (seen.size >= 4 || total + data.length > 524288) {
        omission.detail = "pdf-quarantine-limit";
        continue;
      }
      const nonce = randomBytes(32).toString("hex");
      const doc = receipt({ scope, nonce, turn, bytes: data.length, sha256 });
      const stage = join(dir, ".unbound-" + nonce);
      const target = join(dir, nonce);
      try {
        checkVault(dir);
        mkdirSync(stage, { mode: 0o700 });
        exclusive(join(stage, "payload.bin"), data);
        exclusive(join(stage, "receipt.json"), encode(doc));
        requireCheck(
          !lstatSync(target, { throwIfNoEntry: false }),
          "Duplicate PDF record",
        );
        renameSync(stage, target);
        checkPdfEntry(target);
      } catch {
        throw Error("PDF quarantine failed");
      }
      seen.set(sha256, target);
      total += data.length;
      omission.detail = "pdf-held-locally";
    }
  };
}
type Hold = ReturnType<typeof quarantine>;
const scoped = new WeakMap<object, Hold>();
/** Private capability. Only the local suite runner can bind a fresh vault. */
export function scopePdf<T extends object>(
  control: T,
  dir: string | undefined,
  scope: string | undefined,
) {
  if (dir) {
    requireCheck(scope, "Unbound PDF quarantine");
    scoped.set(
      control,
      quarantine(
        dir,
        digest(JSON.stringify([scope, randomBytes(32).toString("hex")])),
      ),
    );
  }
  return control;
}
export function claimPdf(control?: object) {
  if (!control) return;
  const hold = scoped.get(control);
  scoped.delete(control);
  return hold;
}
export function pdfArchiveCli(args: string[]) {
  const { values } = parseArgs({
    args,
    options: { entry: { type: "string" }, confirm: { type: "string" } },
  });
  if (!values.entry) throw Error("Expected --entry ABSOLUTE-PRIVATE-DIRECTORY");
  const confirmed = checkPdfEntry(values.entry, values.confirm);
  console.log(
    confirmed
      ? "Confirmed private archive. Integrity verified. No file was opened for display or released."
      : "Pending private quarantine. Integrity verified. Review the local receipt before confirming retention.",
  );
}
