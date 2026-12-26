import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { forecasts, projectCommands, projectScript } from "./project.mjs";

const checkout = fileURLToPath(new URL("../", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "basset-docs-"));
const cwd = join(root, "sample");
const read = (file) => JSON.parse(readFileSync(join(cwd, file), "utf8"));

function node(args, expected = 0) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: { HOME: root, TMPDIR: root, PATH: process.env.PATH, LANG: "C.UTF-8" },
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stderr || result.stdout);
  return result.stdout;
}

function cli(example, expected = 0) {
  const [name, command, ...args] = example.split(" ");
  assert.equal(name, "basset");
  assert(["run", "watch", "init", "report"].includes(command));
  assert(!args.some((arg) => /^--(live|trusted|use-login)(=|$)/.test(arg)));
  if (command === "watch") assert(args.includes("--once"));
  return node([join(checkout, "dist/cli.js"), command, ...args], expected);
}

try {
  mkdirSync(cwd);
  assert.match(cli(projectCommands.init), /Created 9 files/);
  const names = readdirSync(cwd);
  assert.equal(read("basset.json").tests.length, 6);
  for (const { command, sessions, turns, cases } of forecasts) {
    const plan = JSON.parse(cli(command));
    assert.deepEqual([plan.sessions, plan.turns], [sessions, turns], command);
    assert.deepEqual(plan.cases.filter((item) => item.selected).map((item) => item.id), cases);
    assert.equal(plan.live, false);
  }
  assert.equal(JSON.parse(cli("basset watch --id correction --profile astra --once")).turns, 3);
  assert.deepEqual(readdirSync(cwd), names);

  cli(projectCommands.check);
  const report = read("reports/current/result.json");
  assert.equal(report.exit, 0);
  assert.equal(report.rows.find((row) => row.id === "files").status, "pass");
  assert.equal(report.rows.filter((row) => row.status === "skipped").length, 5);
  cli(projectCommands.view);
  const html = readFileSync(join(cwd, "reports/view/report.html"), "utf8");
  assert.match(html, /<th scope="row">files <small>structure<\/small>/);
  cli("basset report reports/current/result.json --gate");

  // Resolve the public package import exactly as a project with a local dependency would.
  const scope = join(root, "node_modules/@losoft");
  mkdirSync(scope, { recursive: true });
  symlinkSync(checkout, join(scope, "basset"), "junction");
  writeFileSync(join(cwd, "check.mjs"), projectScript);
  node(["check.mjs"]);
  const api = read("reports/api/result.json");
  assert.deepEqual(api.rows.map((r) => [r.id, r.status]), report.rows.map((r) => [r.id, r.status]));
  assert.notEqual(api.runId, report.runId);
  assert(readFileSync(join(cwd, "reports/api/events.ndjson"), "utf8").includes(api.runId));

  const failure = read("tests/files.json");
  failure.require.push("skills/return-slip/missing.md");
  writeFileSync(join(cwd, "tests/files.json"), JSON.stringify(failure));
  cli("basset run --full --out reports/problem", 1);
  cli("basset report reports/problem/result.json");
  cli("basset report reports/problem/result.json --gate", 1);
  console.log("Starter forecasts, structure checks, API, re-export and stored gate OK");
} finally {
  rmSync(root, { recursive: true, force: true });
}
