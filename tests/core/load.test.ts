import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { loadResult, loadSuite } from "../../src/core/load.ts";
import { plan as planRun } from "../../src/core/planner.ts";

const concept = join(process.cwd(), "examples", "concept");
const caseSchema = join(process.cwd(), "schema", "case.schema.json");
const skill = "skills/rueckgabezettel";
const main = `${skill}/SKILL.md`;
const plan = `${skill}/references/fachplan.md`;

async function workspace(t: TestContext): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), "basset-load-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "projekt");
  await cp(concept, root, { recursive: true });
  return root;
}

async function put(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

async function edit(root: string, path: string, change: (value: any) => void): Promise<void> {
  const value = JSON.parse(await readFile(join(root, path), "utf8"));
  change(value);
  await put(root, path, JSON.stringify(value, null, 2));
}

function skillText(name: string, body: string): string {
  return `---\nname: ${name}\ndescription: Strukturprobe.\n---\n${body}\n`;
}

/** Expects one message and checks that neither the project location nor the given private text leaks into it. */
async function rejects(root: string, message: RegExp, ...secrets: string[]): Promise<void> {
  await assert.rejects(loadSuite(root), (error: Error) => {
    assert.match(error.message, message);
    for (const secret of [root, ...secrets])
      assert.ok(!error.message.includes(secret), "Meldung enthält Privatinhalt");
    assert.equal(error.cause, undefined);
    return true;
  });
}

test("lädt die Beispielsuite mit Eingaben, Abhängigkeiten und Hashes je Fall", async () => {
  const suite = await loadSuite(concept);
  assert.equal(suite.root, concept);
  assert.equal(suite.configPath, "basset.json");
  assert.deepEqual(
    suite.cases.map(({ id }) => id),
    ["dateien", "auswahl", "tuer", "frist", "korrektur", "mehrwert"],
  );
  assert.deepEqual(suite.findings, []);
  assert.deepEqual(suite.dynamic, []);
  assert.deepEqual(suite.dependencies.frist, ["basset.json", main, plan, "tests/frist.json"].sort());
  assert.deepEqual(
    suite.dependencies.mehrwert,
    ["basset.json", main, plan, "tests/frist.json", "tests/mehrwert.json"].sort(),
  );
  for (const { id } of suite.cases) assert.deepEqual(suite.inputs[id], [main, plan].sort());
  for (const path of Object.values(suite.dependencies).flat()) {
    const expected = createHash("sha256")
      .update(await readFile(join(concept, path)))
      .digest("hex");
    assert.equal(suite.files[path], expected, path);
  }
});

const defects: [string, RegExp, string][] = [
  ["typ", /^fehler\/typ\.json:\d+ · \/ · unbekanntes Feld$/, "repeta"],
  ["pfad", /^fehler\/pfad\.json:\d+ · \/require\/0 · Pfad oder Bezeichner nicht erlaubt$/, "privat.txt"],
  [
    "regel",
    /^fehler\/regel\.json:\d+ · \/turns\/1\/drop\/0 · Unbekannte Regel · nie-gesetzt$/,
    "Akkuschrauber",
  ],
  ["vergleich", /^fehler\/vergleich\.json:\d+ · \/subject · /, "Akkuschrauber"],
];
for (const [name, message, secret] of defects) {
  test(`lehnt fehler/${name}.json mit Ort ab`, async (t) => {
    const root = await workspace(t);
    await edit(root, "basset.json", (config) => config.tests.push(`fehler/${name}.json`));
    await rejects(root, message, secret);
  });
}

test("meldet eine fehlende require-Datei als Befund und eine fehlende Abhängigkeit als Fehler", async (t) => {
  const root = await workspace(t);
  await edit(root, "basset.json", (config) => config.tests.push("fehler/referenz.json"));
  const { findings } = await loadSuite(root);
  assert.deepEqual(findings, [
    { id: "plan", path: `${skill}/references/fehlt.md`, reason: "Geforderte Datei fehlt" },
  ]);

  await edit(root, "tests/frist.json", (item) => item.dependsOn.push("docs/fehlt.md"));
  await rejects(root, /^tests\/frist\.json:\d+ · \/dependsOn\/1 · Abhängigkeit fehlt · docs\/fehlt\.md$/);
});

test("nennt bei kaputtem oder mehrdeutigem JSON die Zeile ohne Inhalt", async (t) => {
  const root = await workspace(t);
  await put(root, "tests/frist.json", '{\n  "prompt": GEHEIM\n}');
  await rejects(root, /^tests\/frist\.json(?::\d+)? · kein gültiges JSON$/, "GEHEIM");

  await put(root, "tests/frist.json", '{\n  "GEHEIM": {"a": [1, {}]},\n  "GEHEIM": 2\n}');
  await rejects(root, /^tests\/frist\.json:3 · Feld doppelt angegeben$/, "GEHEIM");
});

test("ordnet Schemafehler der gemeinten Fallart und Regel zu", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/frist.json", (item) => delete item.checks[1].check.op);
  await rejects(root, /\/checks\/1\/check · Pflichtfeld fehlt · op$/);
  await edit(
    root,
    "tests/frist.json",
    (item) => (item.checks[1].check = { op: "file.eq", path: "a.txt", text: 7 }),
  );
  await rejects(root, /\/checks\/1\/check\/text · falscher Datentyp$/);
});

test("verlangt eindeutige Fall- und Profil-IDs", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/tuer.json", (item) => (item.id = "auswahl"));
  await rejects(root, /^tests\/tuer\.json:\d+ · \/id · ID doppelt · auswahl$/);
  await edit(root, "tests/tuer.json", (item) => (item.id = "tuer"));
  await edit(root, "basset.json", (config) => (config.profiles[1].id = "astra"));
  await rejects(root, /^basset\.json:\d+ · \/profiles\/1\/id · Profil doppelt · astra$/);
});

test("erlaubt Ersatz, Entfernen und erneutes Setzen über Turngrenzen", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/korrektur.json", (item) => {
    item.turns.push({ prompt: "Weiter.", set: [item.turns[0].set[0]], drop: ["stopp"] });
  });
  const suite = await loadSuite(root);
  const item = suite.cases.find(({ id }) => id === "korrektur");
  assert.equal(item?.kind === "conversation" && item.turns.length, 4);
});

const contradictions: [string, (item: any) => void, RegExp][] = [
  [
    "zugleich entfernt und gesetzt",
    (item) => item.turns[1].drop.push("zettel"),
    /\/turns\/1\/drop\/0 · Regel zugleich/,
  ],
  [
    "schon entfernt",
    (item) => item.turns.push({ prompt: "Weiter.", set: [], drop: ["zettel"] }),
    /\/turns\/3\/drop\/0 · Unbekannte Regel · zettel$/,
  ],
  [
    "doppelt gesetzt",
    (item) => item.turns[2].set.push({ key: "stopp", check: { op: "write.never" } }),
    /Regel doppelt/,
  ],
  [
    "keine aktive Regel",
    (item) => (item.turns[1] = { prompt: "x", set: [], drop: ["zettel", "zustand"] }),
    /keine aktive/,
  ],
  [
    "nur optionale Regeln",
    (item) => {
      for (const turn of item.turns) for (const rule of turn.set) rule.required = false;
    },
    /ohne Pflichtregel/,
  ],
];
for (const [name, change, message] of contradictions) {
  test(`lehnt ungültige Regelfolge ab · ${name}`, async (t) => {
    const root = await workspace(t);
    await edit(root, "tests/korrektur.json", change);
    await rejects(root, message, "Akkuschrauber");
  });
}

test("hält Schema und Loader bei der Paarzahl gleich", async (t) => {
  const root = await workspace(t);
  const file = "tests/mehrwert.json";
  const schema = JSON.parse(await readFile(caseSchema, "utf8"));
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  const located = /^tests\/mehrwert\.json:11 · \/pairs · /;
  const even = /^tests\/mehrwert\.json:11 · \/pairs · balanced verlangt eine gerade Paarzahl ab 2$/;
  const cases: [pairs: unknown, error?: RegExp][] = [
    [2],
    [8],
    [4503599627370494],
    [7, even],
    [-2, even],
    [0, even],
    [1, even],
    [2.5, located],
    ["8", located],
    [null, located],
    [4503599627370496, /^tests\/mehrwert\.json:11 · \/pairs · Wert zu groß$/],
  ];
  for (const [pairs, error] of cases) {
    const label = `pairs ${JSON.stringify(pairs)}`;
    await edit(root, file, (item) => (item.pairs = pairs));
    const item = JSON.parse(await readFile(join(root, file), "utf8"));
    assert.equal(validate(item), !error, label);
    if (!error) {
      await assert.doesNotReject(loadSuite(root), label);
      continue;
    }
    assert.ok(validate.errors?.some((e) => e.instancePath === "/pairs"), label);
    await rejects(root, error);
  }

  await edit(root, file, (item) => Object.assign(item, { pairs: 2, order: "random" }));
  await rejects(root, /\/order · Wert nicht erlaubt/);
  await edit(root, file, (item) => delete item.order);
  await rejects(root, /Pflichtfeld fehlt · order/);
  await edit(root, file, (item) => (item.order = "balanced"));
  await edit(root, "tests/frist.json", (item) => (item.pairs = 2));
  await rejects(root, /^tests\/frist\.json:\d+ · \/ · unbekanntes Feld$/);
});

test("plant Paare samt Subjekt bis zur größten geraden Paarzahl", async (t) => {
  const root = await workspace(t);
  const ids = ["mehrwert"];
  const both = await planRun({ root, ids });
  assert.deepEqual([both.sessions, both.turns], [34, 34]);
  await edit(root, "tests/mehrwert.json", (item) => (item.pairs = 4503599627370492));
  const large = await planRun({ root, scope: "full", profiles: ["opus"] });
  assert.deepEqual([large.sessions, large.turns], [9007199254740988, 9007199254740990]);
  for (const [pairs, own, total] of [
    [2, 4, 5],
    [4503599627370494, 9007199254740988, 9007199254740989],
  ] as const) {
    await edit(root, "tests/mehrwert.json", (item) => (item.pairs = pairs));
    const planned = await planRun({ root, ids, profiles: ["opus"] });
    assert.equal(planned.cases.find((c) => c.id === "mehrwert")?.sessions, own);
    assert.equal(planned.cases.find((c) => c.id === "frist")?.sessions, 1);
    assert.equal(planned.sessions, total);
    assert.equal(planned.turns, total);
  }
  // Ohne Profilauswahl gelten beide Profile der Beispielsuite.
  await assert.rejects(planRun({ root, ids }), /Invalid session count/);
  // Im vollständigen Plan sprengen die übrigen Fälle die sichere Summe bereits für ein Profil.
  await assert.rejects(planRun({ root, scope: "full", profiles: ["opus"] }), /Unsafe plan size/);
});

test("prüft Vergleich und Discovery über das Schema hinaus", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/mehrwert.json", (item) => (item.metric = "fehlt"));
  await rejects(root, /\/metric · /);
  await edit(root, "tests/mehrwert.json", (item) => (item.metric = "zettel"));
  await edit(root, "tests/auswahl.json", (item) => (item.prompt = "Nutze rueckgabezettel."));
  await rejects(root, /^tests\/auswahl\.json:\d+ · \/prompt · /);
});

test("öffnet nur sichere Pfade unter der Projektwurzel", async (t) => {
  const root = await workspace(t);
  await put(root, "../privat.md", "GEHEIM");
  for (const config of ["../privat.md", "/etc/hostname", "./basset.json", "tests\\frist.json", ""]) {
    await assert.rejects(loadSuite(root, config), /sicherer relativer Pfad/);
  }
  await assert.rejects(loadSuite("examples/concept"), /absoluter Pfad/);

  await put(root, main, skillText("rueckgabezettel", "[Plan](../../../privat.md)"));
  await rejects(root, /SKILL\.md:5 · Link führt zu einem unzulässigen Pfad$/, "GEHEIM", "privat");
  await put(root, main, skillText("rueckgabezettel", "[Plan](%2e%2e/../../privat.md)"));
  await rejects(root, /SKILL\.md:5 · Link führt/, "GEHEIM", "privat");
});

test("folgt weder Datei- noch Verzeichnislinks", async (t) => {
  const root = await workspace(t);
  await put(root, "../extern/fachplan.md", "GEHEIM");
  await symlink(join(root, "../extern/fachplan.md"), join(root, skill, "link.md"));
  await rejects(root, /link\.md · Link, Sonderdatei oder kein Zugriff$/, "GEHEIM");

  await rm(join(root, skill, "link.md"));
  await rm(join(root, skill, "references"), { recursive: true });
  await symlink(join(root, "../extern"), join(root, skill, "references"));
  await rejects(root, /Link, Sonderdatei oder kein Zugriff$/, "GEHEIM");
});

test("bricht bei versteckten Einträgen im Skillbaum ab, statt sie still auszulassen", async (t) => {
  const root = await workspace(t);
  await put(root, `${skill}/.env`, "GEHEIM");
  await rejects(root, /^skills\/rueckgabezettel · enthält einen versteckten Eintrag/, "GEHEIM", ".env");
});

test("meldet Skill-Fehler als Befunde je Fall", async (t) => {
  const root = await workspace(t);
  await edit(root, "basset.json", (config) => (config.tests = ["tests/dateien.json"]));
  const reasons = async (text: string) => {
    await put(root, main, text);
    const { findings } = await loadSuite(root);
    assert.ok(findings.every(({ id, path }) => id === "dateien" && path === main));
    return findings.map(({ reason }) => reason);
  };
  assert.deepEqual(await reasons("Ohne Kopf"), ["Frontmatter fehlt"]);
  assert.deepEqual(await reasons("---\nname: [\n---\n"), ["Frontmatter ist kein gültiges YAML"]);
  assert.deepEqual(await reasons("---\nname: anderer\n---\n"), [
    "name stimmt nicht mit dem Verzeichnis überein",
    "description fehlt oder ist zu lang",
  ]);
  const body =
    "[A](references/a.md)\nLies references/b.md und erzeuge out/c.md.\n```\nreferences/d.md\n```\n`[E](e.md)`";
  assert.deepEqual(await reasons(skillText("rueckgabezettel", body)), [
    `Zeile 5 · lokale Referenz fehlt · ${skill}/references/a.md`,
    `Zeile 6 · lokale Referenz fehlt · ${skill}/references/b.md`,
  ]);

  await rm(join(root, main));
  assert.deepEqual((await loadSuite(root)).findings.slice(0, 1), [
    { id: "dateien", path: main, reason: "SKILL.md fehlt" },
  ]);
});

test("verfolgt Verweise transitiv und gibt bloße Erwähnungen nicht an den Agenten", async (t) => {
  const root = await workspace(t);
  await put(
    root,
    main,
    skillText("rueckgabezettel", "[A](../../docs/a.md#teil)\nÄndere nie intern/konto.json."),
  );
  await put(root, "docs/a.md", "[B]: b.md\n[Web](https://example.invalid/x.md)\n");
  await put(root, "docs/b.md", "[zurück](a.md)\n");
  await put(root, "intern/konto.json", "{}");
  await rejects(root, /mehrwert\.json:\d+ · \/dependsOn · Nicht deklarierte Vergleichsdatei/);
  await edit(
    root,
    "basset.json",
    (config) => (config.tests = config.tests.filter((name: string) => name !== "tests/mehrwert.json")),
  );
  const { dependencies, inputs, files, findings, dynamic } = await loadSuite(root);
  assert.deepEqual(inputs.frist, ["docs/a.md", "docs/b.md", main, plan].sort());
  assert.deepEqual(
    dependencies.frist,
    ["basset.json", "docs/a.md", "docs/b.md", "intern/konto.json", main, plan, "tests/frist.json"].sort(),
  );
  assert.ok(files["intern/konto.json"]);
  assert.deepEqual(findings, []);
  assert.deepEqual(dynamic, []);
});

test("hält gleichnamige Dateien zweier Skills und deren Fälle getrennt", async (t) => {
  const root = await workspace(t);
  const other = "skills/anderer";
  await put(root, `${other}/SKILL.md`, skillText("anderer", "Lies references/fachplan.md."));
  await put(root, `${other}/references/fachplan.md`, await readFile(join(root, plan), "utf8"));
  await put(root, `${other}/scripts/lauf.sh`, "exit 0\n");
  await put(
    root,
    "tests/anderer.json",
    JSON.stringify({
      id: "anderer",
      kind: "structure",
      skill: other,
      dependsOn: [],
      require: [`${other}/SKILL.md`],
    }),
  );
  await edit(root, "basset.json", (config) => config.tests.push("tests/anderer.json"));
  const before = await loadSuite(root);
  assert.equal(before.files[plan], before.files[`${other}/references/fachplan.md`]);
  assert.deepEqual(before.dynamic, ["anderer"]);

  await put(root, plan, "Geändert\n");
  const after = await loadSuite(root);
  assert.notEqual(after.files[plan], before.files[plan]);
  assert.equal(
    after.files[`${other}/references/fachplan.md`],
    before.files[`${other}/references/fachplan.md`],
  );
  assert.ok(after.dependencies.frist?.includes(plan));
  assert.ok(!after.dependencies.anderer?.includes(plan));
});

test("hält Rubriken und Falldateien aus den Agenteneingaben heraus", async (t) => {
  const root = await workspace(t);
  const rubric = `${skill}/rubriken/lesbar.md`;
  await put(root, rubric, "[Anker](../../../docs/anker.md)\n");
  await put(root, "docs/anker.md", "Beispiel\n");
  await put(root, `${skill}/tests/tuer.json`, await readFile(join(root, "tests/tuer.json"), "utf8"));
  await edit(root, "basset.json", (config) => (config.tests[2] = `${skill}/tests/tuer.json`));
  await edit(root, "tests/frist.json", (item) => {
    item.checks.push({ key: "lesbar", required: false, check: { op: "review", rubric } });
  });
  const { inputs, dependencies } = await loadSuite(root);
  for (const files of Object.values(inputs)) assert.deepEqual(files, [main, plan].sort());
  for (const id of ["frist", "mehrwert"]) {
    assert.ok(dependencies[id]?.includes(rubric));
    assert.ok(dependencies[id]?.includes("docs/anker.md"));
  }
  assert.ok(!dependencies.korrektur?.includes(rubric));

  await edit(root, "tests/korrektur.json", (item) => item.dependsOn.push(rubric));
  await rejects(root, /^tests\/korrektur\.json:\d+ · \/dependsOn\/1 · Prüfmaterial/);
  await edit(root, "tests/korrektur.json", (item) => item.dependsOn.pop());
  await put(root, plan, "[Rubrik](../rubriken/lesbar.md)\n");
  await rejects(root, /Prüfmaterial ist aus einer Agenteneingabe verlinkt$/);
});

test("liest das mitgelieferte Messergebnis unverändert", async () => {
  const file = join(concept, "result.json");
  assert.deepEqual(await loadResult(file), JSON.parse(await readFile(file, "utf8")));
});

test("eine Review-Regel allein ersetzt keine objektive Pflichtregel", async (t) => {
  const root = await workspace(t);
  await put(root, "rubrik.md", "Prüfe die Verständlichkeit.");
  await edit(root, "tests/frist.json", (item) => {
    item.checks = [{ key: "lesbar", check: { op: "review", rubric: "rubrik.md" } }];
  });
  await rejects(root, /Pflichtfall ohne Pflichtregel/);
});

test("prüft öffentliche Links vor einem Vergleich und gibt nur deklarierte Arbeitsdateien frei", async (t) => {
  const root = await workspace(t);
  await put(root, "fixtures/auftrag.md", "[Details](details.md)");
  await put(root, "fixtures/details.md", "[Auftrag](auftrag.md)");
  await edit(root, "tests/frist.json", (item) => item.dependsOn.push("fixtures/auftrag.md"));
  await rejects(root, /mehrwert\.json:\d+ · \/dependsOn · Nicht deklarierte Vergleichsdatei/);
  await edit(root, "tests/mehrwert.json", (item) => item.dependsOn.push("fixtures/details.md"));
  const suite = await loadSuite(root);
  assert.deepEqual(suite.sharedInputs.mehrwert, ["fixtures/auftrag.md", "fixtures/details.md"]);
  assert.deepEqual(
    suite.inputs.mehrwert.filter((file) => !file.startsWith(skill + "/")),
    suite.sharedInputs.mehrwert,
  );
  await put(root, "fixtures/details.md", "[Skill](../" + main + ")");
  await rejects(root, /mehrwert\.json:\d+ · \/dependsOn · Nicht deklarierte Vergleichsdatei/);
});
test("Meldung benennt die tatsächliche Abhängigkeit auch bei vorangestelltem Vergleich", async (t) => {
  const root = await workspace(t);
  await put(root, "docs/secret.md", "Private file");
  await edit(root, "basset.json", (config) => (config.tests = ["tests/mehrwert.json", "tests/frist.json"]));
  await edit(root, "tests/frist.json", (item) => item.dependsOn.push("docs/secret.md"));
  await rejects(root, /^tests\/frist\.json:\d+ · \/dependsOn\/1 · Öffentliche Arbeitsdatei/);
});

test("gemeinsame Verzeichnislinks benötigen eine vollständig freigegebene, nicht leere Eingabe", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "fixtures/leer"), { recursive: true });
  await put(root, "fixtures/data/one.md", "Gemeinsame Datei");
  await put(root, "fixtures/data/nested/two.md", "Weitere gemeinsame Datei");
  await edit(root, "tests/frist.json", (item) =>
    item.dependsOn.push("fixtures/auftrag.md", "fixtures/data/one.md"),
  );
  for (const target of [
    "../skills/rueckgabezettel/",
    "../skills/rueckgabezettel/references/",
    "../skills/",
    "leer/",
    "data/",
    "data/\u0024{name}",
  ]) {
    await put(root, "fixtures/auftrag.md", "[Eingabe](" + target + ")");
    await rejects(root, /mehrwert\.json:\d+ · \/dependsOn · Nicht deklarierte Vergleichsdatei/);
  }
  await put(root, "fixtures/auftrag.md", "[Eingabe](data/)");
  await edit(root, "tests/mehrwert.json", (item) => item.dependsOn.push("fixtures/data/nested"));
  const suite = await loadSuite(root);
  const expected = ["fixtures/auftrag.md", "fixtures/data/nested/two.md", "fixtures/data/one.md"];
  assert.deepEqual(suite.sharedInputs.mehrwert, expected);
  assert.deepEqual(
    suite.inputs.mehrwert.filter((file) => !file.startsWith(skill + "/")),
    expected,
  );
});
