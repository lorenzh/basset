import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { exportReports, openReporters } from "../../src/core/reporters.ts";
import type { Format, Result } from "../../src/core/types.ts";

// The default report is a real structure-only run. It contains no agent responses.
const raw = await readFile(resolve(process.cwd(), "examples/concept/result.json"), "utf8");
const example = (): Result => JSON.parse(raw);

async function scratch(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "basset-reporters-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function exportText(t: TestContext, format: Format, result = example()): Promise<string> {
  const summary = await exportReports(result, { formats: [format], out: await scratch(t) });
  assert.deepEqual(summary.errors, []);
  assert.equal(summary.files.length, 1);
  return readFile(summary.files[0], "utf8");
}

test("exports each requested or required format once and leaves the result alone", async (t) => {
  const out = join(await scratch(t), "new", "reports");
  const result = example();
  const exitCode = process.exitCode;
  const summary = await exportReports(result, {
    formats: ["console", "json", "json", "html"],
    required: ["junit", "json"],
    out,
  });

  assert.deepEqual(summary.errors, []);
  assert.equal(summary.requiredFailed, false);
  assert.deepEqual(
    summary.files.map((file) => basename(file)),
    ["result.json", "report.html", "junit.xml"],
  );
  assert.deepEqual((await readdir(out)).sort(), ["junit.xml", "report.html", "result.json"]);
  assert.equal(await readFile(join(out, "result.json"), "utf8"), raw);
  assert.deepEqual(result, example());
  assert.equal(process.exitCode, exitCode);
});

test("returns the console report without touching the output directory", async (t) => {
  const out = join(await scratch(t), "unused");
  const summary = await exportReports(example(), { formats: ["console"], out });
  const text = summary.console ?? "";

  assert.deepEqual(summary.files, []);
  await assert.rejects(access(out), { code: "ENOENT" });
  assert.equal(text.split("\n")[0], `Basset  /  ${example().runId}  /  6 findings`);
  assert.match(text, /\n1 pass · 5 skipped · gate 0\n$/);
  assert.equal(text.split("\n").filter((line) => /^[✓✗?!-] /.test(line)).length, 6);
  assert.match(text, /^✓  files +- +- +#1 +structure +All required files are present$/m);
  assert.doesNotMatch(text.replaceAll("\n", ""), /\p{Cc}/u);
});

test("maps the recorded findings to JUnit per case and profile", async (t) => {
  const xml = await exportText(t, "junit");
  assert.match(xml, /<testsuites name="basset" tests="6" failures="0" errors="0" skipped="5">/);

  const suites = [
    ...xml.matchAll(
      /<testsuite name="([^"]+)" tests="(\d+)" failures="(\d+)" errors="(\d+)" skipped="(\d+)">/g,
    ),
  ].map(([, name, ...counts]) => [name, ...counts.map(Number)]);
  const { rows } = example();
  const names = [...new Set(rows.map((row) => row.id))];
  const expected = names.map((name) => {
    const own = rows.filter((row) => row.id === name);
    return [name, own.length, 0, 0, own.filter((row) => row.status === "skipped").length];
  });
  assert.deepEqual(suites, expected);

  assert.equal([...xml.matchAll(/<testcase /g)].length, 6);
  assert.match(xml, /<testcase classname="files" name="structure · attempt 1"\/>/);
  assert.equal([...xml.matchAll(/<skipped message="Live execution not requested"/g)].length, 5);
  assert.equal([...xml.matchAll(/<property name="exit" value="0"\/>/g)].length, names.length);
});

test("writes self-contained HTML that allows only its own script and style", async (t) => {
  const html = await exportText(t, "html");
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
  assert.match(policy, /^default-src 'none'; /);

  for (const tag of ["script", "style"]) {
    const blocks = [...html.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))];
    assert.equal(blocks.length, 1);
    const digest = createHash("sha256").update(blocks[0][1]).digest("base64");
    assert.ok(policy.includes(`${tag}-src 'sha256-${digest}'`), `${tag} hash`);
  }
  assert.doesNotMatch(html, /https?:|<link|<img|<iframe|\s(?:src|href|on[a-z]+)=/i);

  assert.match(html, /<html lang="en">/);
  assert.match(html, /<p id="count" role="status">6 findings<\/p>/);
  assert.match(html, /<caption>/);
  assert.equal([...html.matchAll(/<th scope="col">/g)].length, 8);
  assert.equal([...html.matchAll(/<th scope="row">/g)].length, 6);
});

/** Resolves the filter values of each HTML row to the option labels a reader sees. */
function filterLabels(html: string): (string | undefined)[][] {
  const options = ["case", "profile", "turn"].map((name) => {
    const list =
      new RegExp(`<label>\\w+ <select name="${name}">(.*?)</select></label>`).exec(html)?.[1] ?? "";
    const labels = new Map(
      [...list.matchAll(/<option value="(\d+)">([^<]*)<\/option>/g)].map(([, value, label]) => [value, label]),
    );
    assert.equal(new Set(labels.values()).size, labels.size, `${name} labels are unique`);
    return labels;
  });
  return [...html.matchAll(/<tr data-case="(\d+)" data-profile="(\d+)" data-turn="(\d+)">/g)].map(
    ([, ...values]) => values.map((value, index) => options[index].get(value)),
  );
}

test("assigns case, profile and turn filter values to every recorded HTML finding", async (t) => {
  const html = await exportText(t, "html");
  assert.deepEqual(
    filterLabels(html),
    example().rows.map((row) => [row.id, "No profile", "No turn"]),
  );
});

test("keeps existing outputs and still writes the other reports", async (t) => {
  const out = await scratch(t);
  await writeFile(join(out, "result.json"), "keep me");
  await symlink(join(out, "elsewhere.html"), join(out, "report.html"));
  const summary = await exportReports(example(), {
    formats: ["html", "console", "junit"],
    required: ["json"],
    out,
  });

  assert.equal(summary.requiredFailed, true);
  assert.equal(summary.errors.length, 2);
  assert.match(summary.errors[0], /^html: output already exists and was left unchanged: .*report\.html$/);
  assert.match(summary.errors[1], /^json: output already exists and was left unchanged: .*result\.json$/);
  assert.equal(await readFile(join(out, "result.json"), "utf8"), "keep me");
  await assert.rejects(access(join(out, "elsewhere.html")), { code: "ENOENT" });
  assert.deepEqual(summary.files, [join(out, "junit.xml")]);
  assert.ok(summary.console);

  const again = await exportReports(example(), { formats: ["junit"], out });
  assert.equal(again.errors.length, 1);
  assert.equal(again.requiredFailed, false);
});

test("reports an unusable output directory and an unknown format per reporter", async (t) => {
  const file = join(await scratch(t), "occupied");
  await writeFile(file, "keep me");
  const summary = await exportReports(example(), {
    formats: ["console", "json", "junit", "pdf" as Format],
    out: file,
  });

  assert.deepEqual(summary.errors.map((error) => error.split(":")[0]).sort(), ["json", "junit", "pdf"]);
  assert.ok(summary.errors.includes("pdf: unknown report format"));
  assert.deepEqual(summary.files, []);
  assert.ok(summary.console);
  assert.equal(await readFile(file, "utf8"), "keep me");
});

test("refuses NDJSON without recorded events", async (t) => {
  const out = await scratch(t);
  const missing = await exportReports(example(), { formats: ["console"], required: ["ndjson"], out });
  assert.equal(missing.requiredFailed, true);
  assert.match(missing.errors.join("\n"), /^ndjson: no run events were supplied/);
  assert.ok(missing.console);

  const empty = await exportReports(example(), { formats: ["ndjson"], events: [], out });
  assert.equal(empty.requiredFailed, false);
  assert.deepEqual(empty.errors, ["ndjson: the supplied event list is empty"]);
  assert.deepEqual(await readdir(out), []);
});

// Node 24+: BASSET_ARCHIVED_RESULT=/path/to/result.json node --test tests/core/reporters.test.ts
// Optional additional regression input from examples/concept/result.json at
// 8c5005b77050a699b31f78740a7693a8f4cc7829. No Git history or network is needed for normal tests.
const archivedPath = process.env.BASSET_ARCHIVED_RESULT;
const ARCHIVED_SHA256 = "d1ea240c186e370b06bded86c8fc46e58367aa656c10fdb55f337f03bd90c593";
if (archivedPath) {
  test("still reports the archived measurement correctly", async (t) => {
    const bytes = await readFile(archivedPath);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), ARCHIVED_SHA256);
    const archivedRaw = bytes.toString("utf8");
    const archived = (): Result => JSON.parse(archivedRaw);
    const { exit, rows, runId } = archived();
    assert.deepEqual([runId, rows.length, exit], ["pilot-20261226", 17, 3]);
    const superseded = rows.filter((row) => row.supersededBy !== null);
    assert.equal(superseded.length, 1);
    const [replaced] = superseded;

    await t.test("json", async (sub) => {
      assert.equal(await exportText(sub, "json", archived()), archivedRaw);
    });

    await t.test("console", async (sub) => {
      const out = join(await scratch(sub), "unused");
      const text = (await exportReports(archived(), { formats: ["console"], out })).console ?? "";
      assert.match(text, /^Basset {2}\/ {2}pilot-20261226 {2}\/ {2}17 findings\n/);
      assert.match(text, /\n12 pass · 4 unclear · 1 superseded · gate 3\n$/);
      const lines = text.split("\n").filter((line) => /^[✓✗?!-] /.test(line));
      assert.equal(lines.length, 17);
      const marked = lines.filter((line) => line.endsWith("(superseded by attempt 2)"));
      assert.equal(marked.length, 1);
      const cells = marked[0].split(/ {2,}/);
      assert.deepEqual(cells.slice(0, 5), ["!", replaced.id, "claude", "T1", "#1"]);
      assert.ok(cells[5].startsWith(replaced.check));
    });

    await t.test("junit", async (sub) => {
      const xml = await exportText(sub, "junit", archived());
      assert.match(xml, /<testsuites name="basset" tests="17" failures="0" errors="4" skipped="1">/);
      const suites = [
        ...xml.matchAll(
          /<testsuite name="([^"]+)" tests="(\d+)" failures="(\d+)" errors="(\d+)" skipped="(\d+)">/g,
        ),
      ].map(([, name, ...counts]) => [name, ...counts.map(Number)]);
      const names = [...new Set(rows.map((row) => `${row.id} (${row.profile})`))];
      const expected = names.map((name) => {
        const own = rows.filter((row) => `${row.id} (${row.profile})` === name);
        const unclear = own.filter((row) => row.status === "unclear").length;
        return [name, own.length, 0, unclear, own.filter((row) => row.supersededBy !== null).length];
      });
      assert.deepEqual(suites, expected);
      assert.equal([...xml.matchAll(/<testcase /g)].length, 17);
      const skipped = xml.matchAll(
        /name="([^"]+) · turn 1 · attempt 1">\s*<skipped message="[^"]*\(superseded by attempt 2\)">/g,
      );
      assert.deepEqual([...skipped].map(([, check]) => check), [replaced.check]);
      assert.equal([...xml.matchAll(/<property name="exit" value="3"\/>/g)].length, names.length);
    });

    await t.test("html", async (sub) => {
      const html = await exportText(sub, "html", archived());
      assert.match(html, /<p id="count" role="status">17 findings<\/p>/);
      assert.equal([...html.matchAll(/<th scope="row">/g)].length, 17);
      assert.deepEqual(
        filterLabels(html),
        rows.map((row) => [row.id, String(row.profile), String(row.turn)]),
      );
    });
  });
}
