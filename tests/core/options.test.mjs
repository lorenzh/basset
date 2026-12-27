// Real files and plans only. No sessions, prompts to providers or fabricated observations.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cpSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planSuite, runSuite } from "../../dist/core/suite/index.js";
import { verifyReport } from "../../dist/core/suite/replay.js";
import { layoutChange, ruleFor } from "../../dist/core/suite/perturbation.js";
const explicit = {
  id: "another",
  model: "model",
  adapter: "codex-acp@2.17.0",
  isolation: "local-box",
  effort: "medium",
};
const sizing = {
  selector: "body",
  property: "gap",
  value: "2rem",
  important: false,
};
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "basset-stack-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync("examples/discovery", root, { recursive: true });
  const skill = "skills/handoff-note";
  const scenario = {
    id: "practice",
    kind: "scenario",
    skill,
    captureProject: true,
    persona: "Use short answers.",
    maxTurns: 3,
    milestones: [
      { id: "start", request: "Create a page." },
      { id: "follow", request: "Improve it." },
    ],
  };
  const config = {
    format: "v1",
    version: 1,
    roles: { subject: "opus", coordinator: "astra" },
    variants: [
      { id: "a", skills: [] },
      { id: "b", skillsFrom: "skills" },
    ],
  };
  const write = (cfg = config, body = scenario) => {
    writeFileSync(join(root, "basset.json"), JSON.stringify(cfg));
    writeFileSync(join(root, "evals/document.test.json"), JSON.stringify(body));
  };
  write();
  return {
    root,
    config,
    scenario,
    write,
    plan: (params = {}) => planSuite({ root, ...params }),
  };
}
test("roles choose one subject, repeated variants do not multiply by other profiles", async (t) => {
  const { root, config, write, plan } = fixture(t);
  const p = await plan();
  assert.deepEqual(
    p.tests.map((a) => [a.profile, a.coordinator, a.skillCount]),
    [
      ["opus", "astra", 0],
      ["opus", "astra", 1],
    ],
  );
  assert.deepEqual(p.presetProfiles, ["opus", "astra"]);
  assert.equal(p.estimate.sessions, 4);
  await assert.rejects(plan({ profiles: ["astra"] }), /subject profile/);
  const report = await runSuite({ root, dryRun: true, reporters: ["json"] });
  assert.deepEqual(verifyReport(report), report);
  write({ ...config, profiles: [{ ...explicit, id: "opus" }] });
  const overridden = await plan();
  assert.deepEqual(overridden.presetProfiles, ["astra"]);
  assert.equal(overridden.profiles.find((p) => p.id === "opus").model, "model");
  write({ ...config, profiles: [explicit], roles: { subject: explicit.id } });
  assert.equal((await plan()).tests[0].profile, explicit.id);
  write({
    ...config,
    roles: undefined,
    profiles: [explicit, { ...explicit, id: "second" }],
    coordinator: "second",
  });
  assert.equal((await plan()).estimate.sessions, 8);
});
test("reject unknown roles, ambiguous selection and unsafe stack edges", async (t) => {
  const { config, root, write, plan } = fixture(t);
  for (const fields of [
    { roles: { subject: "unknown" } },
    { judge: "opus" },
    { coordinator: "astra" },
    { roles: {} },
    { variants: [{ id: "a", skills: [], skillsFrom: "skills" }] },
    { variants: [{ id: "b", skillsFrom: "../skills" }] },
    { variants: [{ id: "b", skillsFrom: "evals" }] },
  ]) {
    write({ ...config, ...fields });
    await assert.rejects(plan());
  }
  write();
  const original = join(root, "skills/handoff-note");
  for (const [name, create] of [
    ["nested", (p) => cpSync(original, p, { recursive: true })],
    ["linked", (p) => symlinkSync(original, p, "dir")],
    ["shared", (p) => linkSync(join(original, "SKILL.md"), p)],
  ]) {
    const path = join(root, "skills", name);
    if (name === "nested") {
      mkdirSync(path);
      create(join(path, "handoff-note"));
    } else create(path);
    await assert.rejects(plan());
    rmSync(path, { recursive: true, force: true });
  }
});
test("affected and incremental identities include the selected stack", async (t) => {
  const { root, plan } = fixture(t);
  const first = await plan();
  const file = join(root, "skills/handoff-note/SKILL.md");
  writeFileSync(file, readFileSync(file, "utf8") + "\nAdditional guidance.");
  assert.notEqual(
    (await plan()).tests[1].fingerprint,
    first.tests[1].fingerprint,
  );
  assert.equal(
    (
      await plan({
        mode: "affected",
        changed: ["skills/removed/SKILL.md"],
        variants: ["b"],
      })
    ).tests.length,
    1,
  );
});
test("only one later synthetic stage can request an explicitly authorized fixture", async (t) => {
  const { config, scenario, write, plan } = fixture(t);
  const [first, second] = scenario.milestones;
  const change = { ...second, perturbation: sizing };
  for (const stages of [
    [{ ...first, perturbation: sizing }, second],
    [first, change, { ...change, id: "other" }],
    [
      first,
      {
        ...change,
        perturbation: { ...sizing, value: "url(http://example.invalid)" },
      },
    ],
  ]) {
    write(config, { ...scenario, milestones: stages });
    await assert.rejects(plan());
  }
  write(config, {
    ...scenario,
    milestones: [first, change],
    captureProject: undefined,
    situation: "Practice",
    assertions: [{ id: "x", type: "contains", value: "x" }],
  });
  await assert.rejects(plan());
  write(config, { ...scenario, milestones: [first, change] });
  const p = await plan();
  assert.match(p.tests[0].perturbationSha256, /^[a-f0-9]{64}$/);
  assert.ok(
    p.warnings.includes("layout-perturbation-needs-separate-live-consent"),
  );
  const options = {
    live: true,
    trusted: true,
    useLogin: true,
    keepProjectSources: true,
    projectOut: join(tmpdir(), "example-private-output"),
  };
  // Plan construction only. It never creates an executor or runs an agent.
  await assert.rejects(plan(options), /authorize/);
  await assert.rejects(
    plan({ ...options, allowPerturbation: true }),
    /authorize/,
  );
  assert.equal(
    (await plan({ ...options, allowPerturbation: true, variants: ["a"] }))
      .estimate.sessions,
    2,
  );
});
test("reject ambiguous documents and any CSS outside a bounded sizing declaration", () => {
  for (const value of [
    "",
    "1url",
    "1px\n",
    "1px;}body{width:3px",
    "url(data:)",
    "12345px",
  ])
    assert.throws(() => ruleFor({ ...sizing, value }));
  for (const fields of [
    { selector: "input" },
    { property: "background-image" },
    { important: "yes" },
    { extra: "no" },
  ])
    assert.throws(() => ruleFor({ ...sizing, ...fields }));
  const link = (href) => '<link rel="stylesheet" href="' + href + '">';
  for (const html of [
    "<!-- </head> -->",
    "<head><base href='/'>" + link("app.css") + "</head>",
    link("//foo.example/app.css"),
    link("../app.css"),
    link("absent.css"),
    link("app.css").repeat(2),
    '<link rel="stylesheet" media="print" href="app.css">',
  ]) {
    assert.throws(() =>
      layoutChange({ "index.html": html, "app.css": "a{}" }, sizing),
    );
  }
  assert.throws(() =>
    layoutChange(
      { "index.html": "<head></head>", "other/index.html": "<head></head>" },
      sizing,
    ),
  );
});

test("support files, role settings and the layout rule change attempt identity", async (t) => {
  const { root, plan, config, scenario, write } = fixture(t);
  const signature = async () =>
    (await plan({ variants: ["b"] })).tests[0].fingerprint;
  const initial = await signature();
  writeFileSync(
    join(root, "skills/handoff-note/extra.md"),
    "Reviewed guidance.",
  );
  const extra = await signature();
  const profiles = [{ ...explicit, id: "astra" }];
  write({ ...config, profiles });
  const role = await signature();
  scenario.milestones[1].perturbation = sizing;
  write({ ...config, profiles }, scenario);
  const layout = await signature();
  assert.equal(new Set([initial, extra, role, layout]).size, 4);
});
test("the documented practice exercise is discoverable in a source checkout", async () => {
  const p = await planSuite({ root: "examples/practice", variants: ["b"] });
  assert.deepEqual(p.estimate, { sessions: 2, minTurns: 4, maxTurns: 10 });
  assert.equal(p.tests[0].skillCount, 1);
  assert.match(p.tests[0].perturbationSha256, /^[a-f0-9]{64}$/);
});

test("fixed diagnostics distinguish document, stylesheet and head failures", () => {
  const link = '<link rel="stylesheet" href="theme.css">';
  for (const [files, code] of [
    [{ "app.css": "a{}" }, "layout-page-missing"],
    [{ "a/index.html": "", "b/index.html": "" }, "layout-page-ambiguous"],
    [{ "index.html": "<!-- </head> -->" }, "layout-head-missing"],
    [{ "index.html": link + link }, "layout-sheets-ambiguous"],
    [{ "index.html": link }, "layout-sheet-missing"],
    [
      {
        "index.html": link.replace(
          "theme.css",
          "https://example.invalid/private.css",
        ),
      },
      "layout-sheet-unsupported",
    ],
    [
      { "index.html": link, "theme.css": ruleFor(sizing) },
      "layout-already-present",
    ],
  ])
    assert.throws(
      () => layoutChange(files, sizing),
      (e) => e.message === code,
    );
});

test("diagnose invalid options and name both files of a duplicated test", async (t) => {
  const { root, config, write, plan } = fixture(t);
  write({ ...config, judge: "astra" });
  await assert.rejects(plan(), /roles.*Put coordinator and judge inside roles/);
  for (const entry of [
    { id: "x" },
    { id: "x", skills: [], skillsFrom: "skills" },
  ]) {
    write({ ...config, variants: [entry] });
    await assert.rejects(
      plan(),
      /variants\/0.*exactly one of skills or skillsFrom/,
    );
  }
  write();
  cpSync(
    join(root, "evals/document.test.json"),
    join(root, "evals/other.spec.json"),
  );
  await assert.rejects(
    plan(),
    /Duplicate test ID practice.*evals\/document.test.json.*evals\/other.spec.json/,
  );
});
test("preflight budgets include the whole selected profile matrix and repeats", async (t) => {
  const { config, write, plan } = fixture(t);
  const auth = { live: true, trusted: true, useLogin: true };
  const budget = {
    sessions: 2,
    tokens: 100,
    secondsPerSession: 120,
    unknown: "warn",
  };
  for (const fields of [
    {},
    {
      profiles: [explicit, { ...explicit, id: "second" }],
      roles: undefined,
      coordinator: "second",
    },
  ]) {
    const cfg = { ...config, ...fields, budget };
    write(cfg);
    const chosen = fields.profiles ? { profiles: [explicit.id] } : {};
    assert.ok((await plan()).warnings.includes("session-budget-too-small"));
    await assert.rejects(
      plan({ ...auth, ...chosen }),
      /needs 4 sessions.*allows 2.*--variant/,
    );
    const one = { ...auth, ...chosen, variants: ["a"] };
    assert.equal((await plan(one)).estimate.sessions, 2);
    await assert.rejects(plan({ ...one, repeat: 2 }), /needs 4 sessions/);
    write({ ...cfg, budget: { ...budget, tokens: 1 } });
    await assert.rejects(plan(one), /Token budget too small/);
  }
});

test("counter arithmetic preserves gaps, resets and independent totals", async () => {
  const { total, usdChange } =
    await import("../../dist/core/suite/measurements.js");
  assert.equal(usdChange(1, 1.25), 0.25);
  assert.equal(usdChange(0, 0), 0);
  for (const pair of [
    [null, 1],
    [1, null],
    [1, 0],
    [1, Infinity],
  ])
    assert.equal(usdChange(...pair), null);
  for (const terms of [
    [],
    [1, null],
    [undefined],
    [Number.MAX_SAFE_INTEGER, 1],
  ])
    assert.equal(total(terms), null);
  assert.equal(total([0, 2, 3]), 5);
});

test("private exercises require an explicitly selected empty capture", async (t) => {
  const { plan } = fixture(t);
  const options = {
    privateExercise: true,
    projectOut: join(tmpdir(), "exercise"),
    keepProjectSources: true,
    variants: ["a"],
  };
  assert.equal((await plan(options)).tests.length, 1);
  for (const fields of [
    { variants: undefined },
    { keepProjectSources: false },
    { projectOut: undefined },
    { repeat: 2 },
    { onObservation: () => {} },
  ])
    await assert.rejects(plan({ ...options, ...fields }), /private-exercise/);
});

test("PDF quarantine needs an explicit private exercise and a disjoint private destination", async (t) => {
  const { root, plan } = fixture(t);
  const dir = mkdtempSync(join(tmpdir(), "basset-dry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const archivePdf = join(dir, "hold");
  const params = {
    root,
    archivePdf,
    variants: ["a"],
    keepProjectSources: true,
    privateExercise: true,
    projectOut: join(dir, "project"),
    out: join(dir, "report"),
    dryRun: true,
    reporters: ["json"],
  };
  await assert.rejects(
    plan({ ...params, privateExercise: false }),
    /private-exercise/,
  );
  for (const path of [
    params.root,
    params.out,
    params.projectOut,
    join(params.projectOut, "nested"),
    "relative",
  ])
    await assert.rejects(
      runSuite({ ...params, archivePdf: path }),
      /PDF quarantine/,
    );
  const report = await runSuite(params);
  assert.ok(!JSON.stringify(report).includes(archivePdf));
  assert.equal(report.tests[0].receipts.length, 0);
});

test("only explicit variant names are withheld from project reviews", async (t) => {
  const { root, config, scenario, write } = fixture(t);
  const { buildPlan } = await import("../../dist/core/suite/plan.js");
  const { prepareProjectReview } = await import("../../dist/scenario/index.js");
  scenario.projectCriteria = [
    {
      id: "start",
      source: "file",
      description: "A startup function is present.",
    },
  ];
  const files = { "main.js": "export default function start(){}" };
  for (const explicit of [false, true]) {
    write(
      {
        ...config,
        variants: explicit ? [{ id: "default", skills: [] }] : undefined,
      },
      scenario,
    );
    const { work } = await buildPlan({ root });
    const { task } = work[0];
    assert.equal(task.variant.id, "default");
    const prepare = () => prepareProjectReview(task, files, {});
    if (explicit) assert.throws(prepare, /not-anonymous/);
    else assert.match(prepare(), /export default/);
  }
});
test("a conflicting private destination leaves its peer uncreated", async (t) => {
  const { root } = fixture(t);
  const dir = mkdtempSync(join(tmpdir(), "basset-dest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "held"), { mode: 0o700 });
  const held = join(dir, "held"),
    fresh = join(dir, "fresh");
  for (const [projectOut, archivePdf] of [
    [held, fresh],
    [fresh, held],
  ]) {
    await assert.rejects(
      runSuite({
        root,
        projectOut,
        archivePdf,
        keepProjectSources: true,
        privateExercise: true,
        variants: ["a"],
        live: true,
        trusted: true,
        useLogin: true,
        signal: AbortSignal.abort(),
        reporters: ["json"],
      }),
      projectOut === held ? /new private project/ : /quarantine/,
    );
    assert.deepEqual(readdirSync(dir), ["held"]);
  }
});
