import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import {
  combineExit,
  exportReports,
  gate,
  loadResult,
  openReporters,
  plan,
  run,
  SessionBudget,
  SharedSessionBudget,
  snapshot,
  summarizePlan,
  type RunEvent,
  type Config,
} from "../../src/index.ts";

const root = resolve("examples/concept");
const sample = await loadResult(join(root, "result.json"));

async function localFolder(t: TestContext) {
  const local = await mkdtemp(join(tmpdir(), "basset-run-"));
  t.after(() => rm(local, { recursive: true, force: true }));
  return local;
}

test("a structure-only run produces stable events and a round-trippable report without changing the process", async (t) => {
  const exit = process.exitCode;
  const p = await plan({ root, scope: "full" });
  const running = await run(p);
  const events: RunEvent[] = [];
  const observed: string[] = [];
  const reports = openReporters([
    {
      name: "delivery",
      onStart: (event) => {
        observed.push(event.type);
      },
      onEvent: (event) => {
        assert.equal(Object.isFrozen(event), true);
        observed.push(event.type);
      },
      onFinish: (result) => {
        assert.equal(Object.isFrozen(result.rows), true);
        observed.push("closed");
      },
    },
  ]);
  for await (const event of running.events) {
    events.push(event);
    reports.publish(event);
  }
  const result = await running.result;
  assert.deepEqual(await reports.close(result), { errors: [], requiredFailed: false });
  assert.deepEqual(observed, [...events.map((e) => e.type), "closed"]);
  assert.equal(result.exit, 0);
  assert.deepEqual(
    result.rows.map((row) => row.status),
    ["pass", "skipped", "skipped", "skipped", "skipped", "skipped"],
  );
  assert.equal(events[0].type, "start");
  assert.equal(events.at(-1)?.type, "finish");
  assert.equal(events.at(-1)?.exit, result.exit);
  assert.deepEqual(
    events.map((event) => event.seq),
    events.map((_, i) => i + 1),
  );
  assert.equal(new Set(events.map((event) => event.eventId)).size, events.length);
  assert.equal(Object.isFrozen(result.rows[0].origin), true);
  assert.throws(() => snapshot(p, result));
  await assert.rejects(run(structuredClone(p)), /original plan/);
  const out = await localFolder(t);
  const output = await exportReports(result, {
    formats: ["console", "html", "json", "junit", "ndjson"],
    out,
    events,
  });
  assert.deepEqual(output.errors, []);
  assert.equal(output.files.length, 4);
  assert.deepEqual(await loadResult(join(out, "result.json")), result);
  const ndjson = await readFile(join(out, "events.ndjson"), "utf8");
  assert.deepEqual(
    ndjson
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line)),
    events,
  );
  for (const file of output.files) {
    const text = await readFile(file, "utf8");
    assert.ok(!text.includes(root));
    assert.doesNotMatch(text, /QV7|CRANE|cordless screwdriver|laser distance meter/);
  }
  assert.equal(process.exitCode, exit);
});

test("incomplete or duplicated real event streams fail only the required reporter", async (t) => {
  const running = await run(await plan({ root, scope: "full" }));
  const events: RunEvent[] = [];
  for await (const e of running.events) events.push(e);
  const result = await running.result;
  const out = await localFolder(t);
  for (const partial of [
    events.slice(1),
    events.slice(0, -1),
    [events[0], ...events],
    [events[0], ...events.slice(2)],
  ]) {
    const report = await exportReports(result, {
      out,
      formats: ["console"],
      required: ["ndjson"],
      events: partial,
    });
    assert.ok(report.console);
    assert.equal(report.requiredFailed, true);
    assert.equal(combineExit(result.exit, report.requiredFailed ? 2 : 0), 2);
    assert.equal(result.exit, 0);
  }
  assert.deepEqual(await readdir(out), []);
  const bounded = openReporters([{ name: "bounded", required: true }], { limit: 1 });
  for (const event of events) bounded.publish(event);
  assert.equal((await bounded.close(result)).requiredFailed, true);
});

test("a missing required file is a concrete structural violation even outside the case filter", async (t) => {
  const local = await localFolder(t);
  await cp(root, local, { recursive: true });
  const path = join(local, "basset.json");
  const config: Config = JSON.parse(await readFile(path, "utf8"));
  config.tests.push("errors/reference.json");
  await writeFile(path, JSON.stringify(config));
  const p = await plan({ root: local, ids: ["deadline"], live: true });
  assert.deepEqual(
    summarizePlan(p).structureFailures.map((f) => f.id),
    ["plan"],
  );
  const result = await (await run(p)).result;
  assert.equal(result.exit, 1);
  assert.equal(result.rows.find((row) => row.id === "plan")?.status, "fail");
  assert.ok(result.rows.every((row) => row.kind === "structure" || row.source === "plan"));
});

test("a policy refusal, underfunding and a missing executor are distinct and never start a session", async () => {
  const live = await plan({ root, scope: "full", live: true });
  const mandatory = live.cases.filter((c) => c.required).reduce((n, c) => n + c.sessions, 0);
  assert.equal(mandatory, 6);
  const coordinator = new SessionBudget({ ...live.budget, sessions: mandatory - 1 });
  const underfunded = await (await run(live, { coordinator })).result;
  assert.equal(underfunded.exit, 4);
  assert.equal(coordinator.available.sessions, mandatory - 1);
  assert.equal((await (await run(live, { policy: { allowLive: false } })).result).exit, 4);
  assert.equal((await (await run(live, { policy: { maxSessions: mandatory - 1 } })).result).exit, 4);
  assert.equal((await (await run(live)).result).exit, 2);
  assert.equal((await (await run(live, { signal: AbortSignal.abort() })).result).exit, 2);
  const optional = await plan({ root, live: true, ids: ["door"] });
  assert.equal((await (await run(optional, { policy: { allowLive: false } })).result).exit, 0);
});

test("a prior structural result keeps its origin without becoming reusable live evidence", async () => {
  assert.equal(gate(sample.rows), 0);
  assert.equal(sample.exit, 0);
  const p = await plan({ root, previous: sample, scope: "full" });
  const result = await (await run(p)).result;
  assert.equal(result.previousRun, sample.runId);
  assert.notEqual(result.runId, sample.runId);
  assert.ok(result.rows.every((row) => row.source !== "reused"));
  assert.deepEqual(sample, await loadResult(join(root, "result.json")));
  await assert.rejects(
    plan({
      root,
      rework: [
        { id: "file", reason: "format", minutes: 1, files: [], actions: ["format"], sourceRun: sample.runId },
      ],
    }),
    /source run/,
  );
});

test("malformed structural exports fail validation without echoing private input", async (t) => {
  const out = await localFolder(t);
  const p = await plan({ root, ids: ["files"] });
  const result = await (await run(p)).result;
  const path = join(out, "result.json");
  await writeFile(path, JSON.stringify({ ...result, private_field: "hidden" }));
  await assert.rejects(
    loadResult(path),
    (e: Error) => /Unknown field/.test(e.message) && !/private_field|hidden/.test(e.message),
  );
  const copy = structuredClone(result);
  copy.rows[0].origin.recordedAt = "2026-02-30T00:00:00Z";
  await writeFile(path, JSON.stringify(copy));
  await assert.rejects(loadResult(path), /recordedAt/);
});

test("a shared price stop or damaged budget reaches the runner before any session", async (t) => {
  const local = await localFolder(t);
  const job = await plan({ root, ids: ["deadline"], profiles: ["opus"], live: true });
  assert.equal(job.budget.unknown, "warn");
  const directory = join(local, "budget");
  SharedSessionBudget.create(directory, { ...job.budget, unknown: "stop" }, ["one"]);
  const coordinator = SharedSessionBudget.open(directory, "one");
  const stopped = await (await run(job, { coordinator })).result;
  assert.equal(stopped.exit, 4);
  assert.match(stopped.rows.find((row) => row.status === "blocked")!.reason, /price|pricing/i);
  assert.equal(coordinator.residual.unreported, 0);
  await rm(directory, { recursive: true });
  const damaged = await (await run(job, { coordinator })).result;
  assert.equal(damaged.exit, 2);
  assert.equal(damaged.rows.find((row) => row.status === "blocked")!.reason, "Budget coordination failed");
  assert.ok(!JSON.stringify(damaged).includes(local));
});
