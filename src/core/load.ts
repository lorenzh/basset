import { basename, isAbsolute, resolve } from "node:path";
import { fail, isSafe, Project, readRegular } from "./paths.ts";
import { scan, type Scan } from "./references.ts";
import type { Case, Config, Result, Rule, StructureFinding, Suite } from "./types.ts";
import {
  checkCase,
  checkConfig,
  checkResult,
  checkSubject,
  conform,
  issue,
  parseJson,
  skillProblems,
  type Source,
} from "./validate.ts";

interface Loaded {
  item: Case;
  path: string;
  source: Source;
}

/** Files that cannot pull in further project files. Anything else, scripts above all, leaves the scope unproven. */
const INERT =
  /(?:\.(?:md|markdown|txt|json|jsonl|ya?ml|toml|csv|tsv|xml|svg|png|jpe?g|gif|webp|pdf|ttf|otf|woff2?)|(?:^|\/)(?:LICENSE|NOTICE))$/i;

function rubrics(item: Case): { path: string; pointer: string }[] {
  let lists: { rules: Rule[]; at: string }[] = [];
  if (item.kind === "behavior") lists = [{ rules: item.checks, at: "/checks" }];
  if (item.kind === "conversation") {
    lists = item.turns.map(({ set }, index) => ({ rules: set, at: `/turns/${index}/set` }));
  }
  return lists.flatMap(({ rules, at }) =>
    rules.flatMap(({ check }, index) =>
      check.op === "review" ? [{ path: check.rubric, pointer: `${at}/${index}/check/rubric` }] : [],
    ),
  );
}

async function loadCases(project: Project, tests: string[]): Promise<Map<string, Loaded>> {
  const cases = new Map<string, Loaded>();
  for (const path of tests) {
    const source = parseJson(await project.read(path), path);
    const item = conform<Case>("case", source);
    checkCase(item, source);
    if (cases.has(item.id)) throw issue(source, "/id", `ID doppelt · ${item.id}`);
    cases.set(item.id, { item, path, source });
  }
  for (const { item, source } of cases.values()) {
    if (item.kind === "effectiveness") checkSubject(item, source, cases.get(item.subject)?.item);
  }
  return cases;
}

/** Collects files and findings per case. Test material is known up front and never becomes agent input. */
class Collector {
  readonly #project: Project;
  readonly #testMaterial: Set<string>;
  readonly #scans = new Map<string, Promise<Scan>>();

  constructor(project: Project, testMaterial: Set<string>) {
    this.#project = project;
    this.#testMaterial = testMaterial;
  }

  #scan(file: string, skill: string): Promise<Scan> {
    const key = `${skill}\n${file}`;
    let result = this.#scans.get(key);
    if (!result) this.#scans.set(key, (result = scan(this.#project, file, skill)));
    return result;
  }

  /** Follows links until no new file appears. The visited set also ends cycles. */
  async #follow(start: Iterable<string>, skill: string): Promise<Set<string>> {
    const visited = new Set(start);
    for (const file of visited) {
      for (const link of (await this.#scan(file, skill)).links) visited.add(link);
    }
    return visited;
  }

  async #skill({
    item,
    source,
  }: Loaded): Promise<{ files: string[]; problems: Omit<StructureFinding, "id">[] }> {
    const main = `${item.skill}/SKILL.md`;
    if (this.#testMaterial.has(main)) throw issue(source, "/skill", "SKILL.md ist zugleich Prüfmaterial");
    if ((await this.#project.entry(item.skill)) !== "directory") {
      return { files: [], problems: [{ path: item.skill, reason: "Skillverzeichnis fehlt" }] };
    }
    const files = (await this.#project.tree(item.skill)).filter((file) => !this.#testMaterial.has(file));
    if (!files.includes(main)) return { files, problems: [{ path: main, reason: "SKILL.md fehlt" }] };
    const reasons = skillProblems(await this.#project.read(main), basename(item.skill));
    return { files, problems: reasons.map((reason) => ({ path: main, reason })) };
  }

  async #declared({ item, source }: Loaded): Promise<string[]> {
    const files: string[] = [];
    for (const [index, path] of item.dependsOn.entries()) {
      const pointer = `/dependsOn/${index}`;
      if (this.#testMaterial.has(path))
        throw issue(source, pointer, "Prüfmaterial darf keine Agenteneingabe sein");
      const entry = await this.#project.entry(path);
      if (entry === "missing") throw issue(source, pointer, `Abhängigkeit fehlt · ${path}`);
      const found = entry === "file" ? [path] : await this.#project.tree(path);
      for (const file of found) {
        if (this.#testMaterial.has(file)) continue;
        if (
          !file.startsWith(item.skill + "/") &&
          (!/^(?:assets|fixtures|inputs)\//.test(file) ||
            /(?:^|\/)(?:SKILL|AGENTS|CLAUDE|GEMINI)\.md$/i.test(file))
        )
          throw issue(source, pointer, "Öffentliche Arbeitsdatei außerhalb der erlaubten Eingaben");
        files.push(file);
      }
    }
    return files;
  }

  async collect(owner: Loaded, subject: Loaded | undefined, config: string) {
    const { item } = owner;
    const members = subject ? [owner, subject] : [owner];
    const skill = await this.#skill(owner);
    const problems = [...skill.problems];

    const declared: string[] = [];
    const reviewed: string[] = [];
    for (const member of members) {
      declared.push(...(await this.#declared(member)));
      for (const { path, pointer } of rubrics(member.item)) {
        if ((await this.#project.entry(path)) !== "file")
          throw issue(member.source, pointer, `Rubrik fehlt · ${path}`);
        reviewed.push(path);
      }
    }

    // Only the explicit public inputs cross into the arm without a skill.
    // Following arbitrary skill links here could reveal exclusive reference material.
    const sharedInputs = [...new Set(declared.filter((file) => !file.startsWith(item.skill + "/")))].sort();
    const inputs = await this.#follow([...skill.files, ...declared], item.skill);
    for (const file of inputs) {
      if (this.#testMaterial.has(file))
        throw fail(file, "Prüfmaterial ist aus einer Agenteneingabe verlinkt");
    }
    if (item.kind === "effectiveness") {
      const explicit = new Set(sharedInputs);
      // A folder link refers to the same material only when all visible files are
      // explicitly shared. Never expand declarations by following a link.
      const folders = new Set<string>();
      for (const path of sharedInputs) {
        const scan = await this.#scan(path, item.skill);
        if (scan.unresolved)
          throw issue(owner.source, "/dependsOn", "Nicht deklarierte Vergleichsdatei · " + path);
        for (const folder of scan.folders) folders.add(folder);
      }
      for (const folder of folders) {
        const publicPath = /^(?:assets|fixtures|inputs)(?:\/|$)/.test(folder);
        const members = publicPath
          ? (await this.#project.tree(folder)).filter((f) => !this.#testMaterial.has(f))
          : [];
        if (!members.length || members.some((f) => !explicit.has(f)))
          throw issue(owner.source, "/dependsOn", "Nicht deklarierte Vergleichsdatei · " + folder);
      }
      const linkedWork = await this.#follow(sharedInputs, item.skill);
      // A reference from public material into private skill knowledge would
      // dangle in vanilla. Reject it, including links reached through a cycle.
      const hidden = [...linkedWork].find((file) => !explicit.has(file));
      const extra = [...inputs].find((file) => !file.startsWith(item.skill + "/") && !explicit.has(file));
      if (hidden || extra)
        throw issue(owner.source, "/dependsOn", "Nicht deklarierte Vergleichsdatei · " + (hidden ?? extra));
    }
    const linked = await this.#follow([...inputs, ...reviewed], item.skill);
    const dependencies = new Set([config, ...members.map(({ path }) => path), ...linked]);
    let dynamic = [...inputs].some((file) => !INERT.test(file));
    for (const file of linked) {
      const found = await this.#scan(file, item.skill);
      if (found.unsafe !== null)
        throw fail(`${file}:${found.unsafe}`, "Link führt zu einem unzulässigen Pfad");
      problems.push(...found.missing.map((reason) => ({ path: file, reason })));
      // A path in running text affects selection only. Handing the file to an agent takes a link or dependsOn.
      for (const mention of found.mentions) dependencies.add(mention);
      dynamic ||= found.dynamic;
    }

    if (item.kind === "structure") {
      for (const path of item.require) {
        const entry = await this.#project.entry(path);
        if (entry === "file") dependencies.add(path);
        else
          problems.push({
            path,
            reason: entry === "missing" ? "Geforderte Datei fehlt" : "Keine reguläre Datei",
          });
      }
    }
    for (const file of dependencies) await this.#project.read(file);
    return {
      inputs: [...inputs].sort(),
      sharedInputs,
      dependencies: [...dependencies].sort(),
      findings: problems.map((problem): StructureFinding => ({ id: item.id, ...problem })),
      dynamic,
    };
  }
}

/** Loads and checks a suite without starting anything. Defects in a skill become findings, all others throw. */
export async function loadSuite(root: string, config = "basset.json"): Promise<Suite> {
  if (!isAbsolute(root)) throw new Error("Die Projektwurzel muss ein absoluter Pfad sein");
  if (!isSafe(config)) throw new Error("Die Konfiguration muss ein sicherer relativer Pfad sein");
  const project = new Project(resolve(root));
  const source = parseJson(await project.read(config), config);
  const settings = conform<Config>("config", source);
  checkConfig(settings, source);
  const cases = await loadCases(project, settings.tests);

  const loaded = [...cases.values()];
  const reviewed = loaded.flatMap(({ item }) => rubrics(item).map(({ path }) => path));
  const collector = new Collector(project, new Set([config, ...settings.tests, ...reviewed]));
  const inputs: [string, string[]][] = [];
  const sharedInputs: [string, string[]][] = [];
  const dependencies: [string, string[]][] = [];
  const findings: StructureFinding[] = [];
  const dynamic: string[] = [];
  for (const owner of loaded) {
    const { item } = owner;
    const subject = item.kind === "effectiveness" ? cases.get(item.subject) : undefined;
    const scope = await collector.collect(owner, subject, config);
    inputs.push([item.id, scope.inputs]);
    sharedInputs.push([item.id, scope.sharedInputs]);
    dependencies.push([item.id, scope.dependencies]);
    findings.push(...scope.findings);
    if (scope.dynamic) dynamic.push(item.id);
  }
  return {
    root: project.root,
    configPath: config,
    config: settings,
    cases: loaded.map(({ item }) => item),
    inputs: Object.fromEntries(inputs),
    sharedInputs: Object.fromEntries(sharedInputs),
    dependencies: Object.fromEntries(dependencies),
    files: Object.fromEntries([...project.hashes].sort(([a], [b]) => (a < b ? -1 : 1))),
    findings,
    dynamic,
  };
}

/** Reads one recorded result as data. The path comes from the caller and may lie outside a project. */
export async function loadResult(file: string): Promise<Result> {
  const label = basename(file);
  const source = parseJson(await readRegular(resolve(file), label), label);
  const result = conform<Result>("result", source);
  checkResult(result, source);
  return result;
}
