import { reportGuide } from "./report-guide.ts";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Row } from "./plan.ts";

function escape(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function details(dir: string, row: Row) {
  const title =
    escape(row.key) +
    " · " +
    escape(row.agent) +
    " #" +
    row.n +
    " · Reviewer " +
    escape(row.judge);
  const label =
    row.review?.pass === undefined
      ? "Unrated"
      : row.review.pass
        ? "Positive"
        : "Negative";
  let body = "No local review explanation available.";
  if (
    row.answerId &&
    row.fingerprint &&
    [row.answerId, row.fingerprint].every((x) => /^[a-f0-9]{64}$/.test(x))
  ) {
    try {
      const path = resolve(
        dir,
        row.answerId + "-" + row.fingerprint + "-grade.txt",
      );
      const grade = JSON.parse(readFileSync(path, "utf8"));
      body =
        (grade.criterion
          ? "<b>Criterion</b><p>" + escape(grade.criterion) + "</p>"
          : "") +
        "<b>Review</b><p>" +
        escape(grade.reason) +
        "</p>" +
        (grade.source
          ? "<b>" +
            escape(grade.source) +
            "</b><blockquote>" +
            escape(grade.quote) +
            "</blockquote>"
          : "");
    } catch {
      /* Baselines from CI omit private artifacts. */
    }
  }
  return (
    "<details><summary>" +
    label +
    " · " +
    title +
    "</summary>" +
    body +
    "</details>"
  );
}

export function writeReviews(out: string, rows: Row[]) {
  const dir = resolve(out, "private");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const body = rows
    .filter((r) => r.judge)
    .map((r) => details(dir, r))
    .join("");
  writeFileSync(
    resolve(dir, "reviews.html"),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>Private cross-reviews · Basset</title>
  <style>body{margin:4vw auto;max-width:860px;padding:0 4vw;background:#f4f4ef;color:#143e3d;font:16px/1.5 system-ui}details{background:white;border-radius:12px;padding:16px;margin:12px 0;overflow-wrap:anywhere}summary{cursor:pointer;font-weight:bold}details[open] summary{margin-bottom:20px}blockquote{white-space:pre-wrap;margin:10px 0;border-left:3px solid #197764;padding:10px}</style>
  <h1>Private cross-reviews</h1>${reportGuide}<p>Keep this file local. Excerpts may include task data, answers or command output. Matching a quotation confirms its source. The interpretation is advisory.</p>${body}</html>`,
    { mode: 0o600 },
  );
}
