import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseFragment } from "parse5";
import { parse as parseYaml } from "yaml";
import { planSuite } from "@losoft/basset/suite";
import { pages as guidePages } from "../site/manual/guides.mjs";
import { pages as referencePages } from "../site/manual/reference.mjs";
import { checkCoverage } from "../site/manual/reference/check.mjs";
import { version, revision } from "../site/manual/reference/html.mjs";
import { declarations } from "./doc-declarations.mjs";

const read = (path) => readFileSync(path, "utf8");
const data = (path) => JSON.parse(read(path));
const { ajv, ...covered } = checkCoverage();
const release = data("site/release.json");
assert.equal(
  version,
  release.version,
  "Review the manual against the new release",
);
const api = await declarations();
assert.deepEqual(
  data("site/manual/reference/declarations.json"),
  api,
  "Check API changes, then node scripts/doc-declarations.mjs --generate",
);
const methods = Object.values(api).reduce(
  (n, items) => n + Object.keys(items).length,
  0,
);
const pages = [...guidePages(), ...referencePages()];
const keys = new Map();
const urls = [];
const blocks = [];
const attr = (node, name) => node.attrs?.find((x) => x.name === name)?.value;
const plain = (node) =>
  node.value ?? node.childNodes?.map(plain).join("") ?? "";
for (const page of pages) {
  const { slug, html } = page;
  assert(!keys.has(slug), "Duplicate page " + slug);
  const ids = new Set();
  keys.set(slug, ids);
  function inspect(node) {
    const id = attr(node, "id");
    if (id) {
      assert(!ids.has(id), "Duplicate anchor " + slug + "#" + id);
      ids.add(id);
    }
    if (node.nodeName === "h2" || node.nodeName === "h3")
      assert(id, slug + " missing a heading anchor");
    if (node.nodeName === "a") urls.push([slug, attr(node, "href")]);
    if (node.nodeName === "pre") {
      const code = node.childNodes.find((x) => x.tagName === "code");
      assert(code, "Use a code block in " + slug);
      blocks.push({
        slug,
        lang: attr(code, "class")?.replace(/^language-/, ""),
        text: plain(code),
      });
    }
    for (const child of node.childNodes ?? []) inspect(child);
  }
  inspect(parseFragment(html));
}
for (const [slug, href] of urls) {
  assert(href, slug + " empty href");
  if (href.startsWith("@") || href.startsWith("#")) {
    const [page, id] = href.startsWith("@")
      ? href.slice(1).split("#")
      : [slug, href.slice(1)];
    assert(
      keys.has(page) && (!id || keys.get(page).has(id)),
      slug + " → " + href,
    );
  }
  const prefix = "https://github.com/lorenzh/basset/blob/" + revision + "/";
  if (href.startsWith(prefix))
    assert(existsSync(href.slice(prefix.length).split("#")[0]), href);
}
function check(program, args, opts = {}) {
  const run = spawnSync(program, args, {
    encoding: "utf8",
    timeout: 30000,
    ...opts,
  });
  assert.equal(
    run.status,
    0,
    program + " " + args.join(" ") + " " + (run.error?.message ?? run.stderr),
  );
  return run.stdout;
}
const node = process.execPath;
const cli = (...args) => check(node, [resolve("dist/cli.js"), ...args]);
const help = cli("--help");
const optRe = /--[a-z][a-z-]*/g;
const flags = new Set([...(help.match(optRe) ?? []), "--help"]);
const cliText = plain(parseFragment(pages.find((p) => p.slug === "cli").html));
for (const flag of flags)
  assert(
    new Set(cliText.match(optRe)).has(flag),
    "Undocumented CLI option " + flag,
  );
const examples = [];
const counts = {};
for (const { slug, lang, text } of blocks) {
  counts[lang] = (counts[lang] ?? 0) + 1;
  if (lang === "json") {
    const value = JSON.parse(text);
    const kind = value.format === "v1" ? "suite" : "module";
    const validate = ajv.getSchema("https://docs.example/" + kind);
    assert(validate(value), slug + " " + ajv.errorsText(validate.errors));
    examples.push({ slug, kind, value });
  } else if (lang === "js")
    check(node, ["--check", "--input-type=module"], { input: text });
  else if (lang === "bash") check("bash", ["-n"], { input: text });
  else if (lang === "yaml") assert(parseYaml(text)?.jobs, slug + " workflow");
}
const scratch = mkdtempSync(join(tmpdir(), "basset-manual-"));
const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof text === "string" ? text : JSON.stringify(text));
};
try {
  const desk = join(scratch, "desk");
  const settings = examples.filter((e) => e.kind === "suite");
  const tests = examples.filter((e) => e.kind === "module");
  for (const { value } of tests)
    put(join(desk, "evals", value.id + ".test.json"), value);
  put(
    join(desk, "skills/pickup-note/SKILL.md"),
    blocks.find(
      (b) => b.slug === "test-your-first-skill" && b.lang === "markdown",
    ).text,
  );
  put(
    join(desk, "skills/note/SKILL.md"),
    "---\nname: note\ndescription: Write short project notes.\n---\n\nUse a concise heading.\n",
  );
  put(join(desk, "fixtures/library/hours.txt"), "Thursday, Oak Desk, 17:00\n");
  put(
    join(desk, "basset.json"),
    settings.find((s) => s.slug === "test-your-first-skill").value,
  );
  const plan = await planSuite({ root: desk, dryRun: true });
  assert.deepEqual(
    new Set(plan.tests.map((t) => t.id)),
    new Set(tests.map((t) => t.value.id)),
  );
  assert.equal(plan.live, false);
  assert.deepEqual(
    plan.budget,
    settings.find((s) => s.slug === "budgets").value.budget,
  );
  for (const [i, { value }] of settings.entries()) {
    const root = join(scratch, "settings-" + i);
    const behavior = !!value.variants && !!value.roles?.judge;
    put(join(root, "basset.json"), value);
    cpSync(join(desk, "skills/note"), join(root, "skills/note"), {
      recursive: true,
    });
    put(
      join(root, "evals/note.test.json"),
      behavior
        ? data("examples/suite/tests/note.json")
        : tests.find((t) => t.slug === "basset-json").value,
    );
    if (behavior) {
      for (const path of ["skills/handoff-note", "previous/handoff-note"])
        cpSync("examples/suite/" + path, join(root, path), { recursive: true });
      put(join(root, "rules/team.md"), "Use concise language.\n");
    }
    const configPlan = await planSuite({ root, dryRun: true });
    assert(configPlan.tests.length > 0);
    assert.equal(configPlan.live, false);
  }
  const starter = join(scratch, "starter");
  mkdirSync(starter);
  cli("init", "--root", starter, "--suite");
  const out = join(scratch, "report");
  cli(
    "run",
    "--root",
    starter,
    "--full",
    "--dry-run",
    "--reporter",
    "json",
    "--out",
    out,
  );
  const report = data(join(out, "result.json"));
  assert.equal(report.plan.live, false);
  assert.equal(report.tests.flatMap((t) => t.receipts).length, 0);
  cli(
    "report",
    join(out, "result.json"),
    "--gate",
    "--reporter",
    "html",
    "--reporter",
    "junit",
    "--out",
    join(scratch, "replay"),
  );
  assert(existsSync(join(scratch, "replay/report.html")));
  assert(existsSync(join(scratch, "replay/junit.xml")));
  const duplicate = join(desk, "evals/duplicate.test.json");
  put(duplicate, tests[0].value);
  await assert.rejects(
    planSuite({ root: desk, dryRun: true }),
    /Duplicate test ID/,
  );
  const bad = data(join(starter, "basset.json"));
  bad.variants[0].skillsFrom = "skills";
  put(join(starter, "basset.json"), bad);
  await assert.rejects(
    planSuite({ root: starter, dryRun: true }),
    /exactly one/,
  );
  console.log(
    JSON.stringify({
      ...covered,
      pages: pages.length,
      links: urls.length,
      flags: flags.size,
      methods,
      examples: counts,
    }),
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
