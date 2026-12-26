import { readFileSync } from "node:fs";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import { parseDocument } from "yaml";
import { decode, fail } from "./paths.ts";
import type { Case, Config, Result, Rule } from "./types.ts";

/** Parsed JSON plus the line of every JSON Pointer, so errors can name a place without quoting content. */
export interface Source {
  label: string;
  value: unknown;
  lines: Map<string, number>;
}

const ajv = new Ajv2020({ strict: true, allErrors: true, formats: { "date-time": isDateTime } });
const validators = new Map<string, ValidateFunction>();

function validator(name: "config" | "case" | "result"): ValidateFunction {
  let validate = validators.get(name);
  if (!validate) {
    const schema = new URL(`../../schema/${name}.schema.json`, import.meta.url);
    validate = ajv.compile(JSON.parse(readFileSync(schema, "utf8")));
    validators.set(name, validate);
  }
  return validate;
}

function isDateTime(value: string): boolean {
  const match = /^(\d{4})-(\d\d)-(\d\d)[Tt](\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:[Zz]|[+-](\d\d):(\d\d))$/.exec(
    value,
  );
  if (!match) return false;
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] = match
    .slice(1)
    .map((part) => Number(part ?? 0)) as [number, number, number, number, number, number, number, number];
  // Day 0 of the next month is the last day of this one.
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return (
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= days &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= 23 &&
    offsetMinute <= 59
  );
}

export function issue(source: Source, pointer: string, reason: string): Error {
  let known = pointer;
  while (known && !source.lines.has(known)) known = known.slice(0, known.lastIndexOf("/"));
  return fail(`${source.label}:${source.lines.get(known) ?? 1}`, `${pointer || "/"} · ${reason}`);
}

function escape(key: string): string {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

/** JSON.parse has already accepted the text. This pass records lines and rejects repeated field names. */
function indexLines(source: Source, text: string): void {
  const stack: { path: string; keys: Set<string> | null; key: string | null; index: number }[] = [];
  let line = 1;
  for (const [token] of text.matchAll(/"(?:[^"\\]+|\\.)*"|[{}[\],:\n]|[^\s{}[\],:"]+/g)) {
    const top = stack.at(-1);
    if (token === "\n") line += 1;
    else if (token === "}" || token === "]") stack.pop();
    else if (token === "," && top) {
      top.key = null;
      top.index += 1;
    } else if (token === ":") continue;
    else if (top?.keys && top.key === null) {
      const key = JSON.parse(token) as string;
      const path = `${top.path}/${escape(key)}`;
      if (top.keys.has(key)) throw fail(`${source.label}:${line}`, "Feld doppelt angegeben");
      top.keys.add(key);
      top.key = key;
      source.lines.set(path, line);
    } else {
      const path = top ? `${top.path}/${top.keys ? escape(top.key ?? "") : top.index}` : "";
      if (!source.lines.has(path)) source.lines.set(path, line);
      if (token === "{" || token === "[") {
        stack.push({ path, keys: token === "{" ? new Set() : null, key: null, index: 0 });
      }
    }
  }
}

export function parseJson(bytes: Uint8Array, label: string): Source {
  const text = decode(bytes);
  if (text === null) throw fail(label, "kein gültiges UTF-8");
  const source: Source = { label, value: undefined, lines: new Map() };
  try {
    source.value = JSON.parse(text);
  } catch (error) {
    // V8 quotes the input in its message. Only the trailing position is safe to pass on.
    const position = /at position (\d+)(?: \(line \d+ column \d+\))?$/.exec((error as Error).message)?.[1];
    const line = position ? `:${text.slice(0, Number(position)).split("\n").length}` : "";
    throw fail(`${label}${line}`, "kein gültiges JSON");
  }
  indexLines(source, text);
  return source;
}

/** Drops errors from oneOf branches whose kind or op does not match, so the intended variant explains itself. */
function relevant(errors: ErrorObject[]): ErrorObject | undefined {
  const rejected = errors
    .filter((error) => error.keyword === "const" && /\/(?:kind|op)$/.test(error.instancePath))
    .map((error) => ({
      branch: error.schemaPath.slice(0, error.schemaPath.lastIndexOf("/properties/") + 1),
      place: error.instancePath.slice(0, error.instancePath.lastIndexOf("/")),
    }));
  const open = errors.filter(
    (error) =>
      !rejected.some(
        ({ branch, place }) => error.schemaPath.startsWith(branch) && error.instancePath.startsWith(place),
      ),
  );
  return open.find((error) => error.keyword !== "oneOf") ?? open[0] ?? errors[0];
}

const REASONS: Record<string, string> = {
  type: "falscher Datentyp",
  enum: "Wert nicht erlaubt",
  const: "Wert nicht erlaubt",
  pattern: "Pfad oder Bezeichner nicht erlaubt",
  format: "kein gültiger Zeitpunkt",
  uniqueItems: "Eintrag doppelt",
  oneOf: "passt zu keiner erlaubten Variante",
  minItems: "zu wenige Einträge",
  minLength: "darf nicht leer sein",
  minimum: "Wert zu klein",
  maximum: "Wert zu groß",
};

export function conform<T>(name: "config" | "case" | "result", source: Source): T {
  const validate = validator(name);
  if (validate(source.value)) return source.value as T;
  const error = relevant(validate.errors ?? []);
  if (error?.keyword === "additionalProperties") {
    // The line leads to the field. Its name is free text and stays out of the message.
    const field = `${error.instancePath}/${escape(String(error.params.additionalProperty))}`;
    throw fail(
      `${source.label}:${source.lines.get(field) ?? 1}`,
      `${error.instancePath || "/"} · unbekanntes Feld`,
    );
  }
  if (
    name === "case" &&
    error?.instancePath === "/pairs" &&
    (error.keyword === "minimum" || error.keyword === "multipleOf")
  ) {
    throw issue(source, "/pairs", "balanced verlangt eine gerade Paarzahl ab 2");
  }
  if (error?.keyword === "required") {
    throw issue(source, error.instancePath, `Pflichtfeld fehlt · ${error.params.missingProperty}`);
  }
  throw issue(source, error?.instancePath ?? "", REASONS[error?.keyword ?? ""] ?? "verletzt das Schema");
}

function uniqueProfiles(profiles: { id: string }[], source: Source): Set<string> {
  const ids = new Set<string>();
  for (const [index, { id }] of profiles.entries()) {
    if (ids.has(id)) throw issue(source, `/profiles/${index}/id`, `Profil doppelt · ${id}`);
    ids.add(id);
  }
  return ids;
}

export function checkConfig(config: Config, source: Source): void {
  uniqueProfiles(config.profiles, source);
}

/** Follows the active rules turn by turn. A later turn may replace or drop earlier rules, contradictions fail. */
function checkRules(item: Case, source: Source): void {
  let turns: { set: Rule[]; drop: string[]; at: string; rules: string }[];
  if (item.kind === "behavior") turns = [{ set: item.checks, drop: [], at: "", rules: "/checks" }];
  else if (item.kind === "conversation") {
    turns = item.turns.map(({ set, drop }, index) => ({
      set,
      drop,
      at: `/turns/${index}`,
      rules: `/turns/${index}/set`,
    }));
  } else return;

  const active = new Set<string>();
  let mandatory = false;
  for (const { set, drop, at, rules } of turns) {
    const keys = new Set<string>();
    for (const [index, rule] of set.entries()) {
      if (keys.has(rule.key)) throw issue(source, `${rules}/${index}/key`, `Regel doppelt · ${rule.key}`);
      keys.add(rule.key);
      mandatory ||= rule.required !== false && rule.check.op !== "review";
    }
    for (const [index, key] of drop.entries()) {
      if (keys.has(key))
        throw issue(source, `${at}/drop/${index}`, `Regel zugleich entfernt und gesetzt · ${key}`);
      if (!active.delete(key)) throw issue(source, `${at}/drop/${index}`, `Unbekannte Regel · ${key}`);
    }
    for (const key of keys) active.add(key);
    if (!active.size) throw issue(source, at, "keine aktive Regel in diesem Turn");
  }
  if (item.required !== false && !mandatory) throw issue(source, "", "Pflichtfall ohne Pflichtregel");
}

export function checkCase(item: Case, source: Source): void {
  checkRules(item, source);
  if (item.kind === "discovery") {
    const name = item.skill.slice(item.skill.lastIndexOf("/") + 1).replaceAll(".", "\\.");
    if (new RegExp(`(?<![\\p{L}\\p{N}_-])${name}(?![\\p{L}\\p{N}_-])`, "u").test(item.prompt)) {
      throw issue(source, "/prompt", "Discovery-Aufgabe nennt die Skill-Kennung");
    }
  }
}

/** Resolves subject and metric. Both arms must measure the same skill with a rule that needs no reviewer. */
export function checkSubject(
  item: Extract<Case, { kind: "effectiveness" }>,
  source: Source,
  subject?: Case,
): void {
  if (subject?.kind !== "behavior")
    throw issue(source, "/subject", "subject verweist auf keinen Behavior-Fall");
  if (subject.skill !== item.skill)
    throw issue(source, "/skill", "Vergleich und subject verwenden verschiedene Skills");
  const rule = subject.checks.find(({ key }) => key === item.metric);
  if (!rule || rule.check.op === "review")
    throw issue(source, "/metric", "metric verweist auf keine objektive Regel");
}

/** Name and description rules of the Agent Skills format. Returns fixed reasons without quoting the file. */
export function skillProblems(bytes: Uint8Array, directory: string): string[] {
  const text = decode(bytes);
  if (text === null) return ["kein gültiges UTF-8"];
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1];
  if (header === undefined) return ["Frontmatter fehlt"];
  const document = parseDocument(header);
  if (document.errors.length) return ["Frontmatter ist kein gültiges YAML"];

  const problems: string[] = [];
  const name = document.get("name");
  const description = document.get("description");
  if (typeof name !== "string" || name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    problems.push("name fehlt oder ist unzulässig");
  } else if (name !== directory) problems.push("name stimmt nicht mit dem Verzeichnis überein");
  if (typeof description !== "string" || !description.trim() || [...description].length > 1024) {
    problems.push("description fehlt oder ist zu lang");
  }
  return problems;
}

/** Links inside a result. A replaced attempt or a live verdict without its evidence would look settled. */
export function checkResult(result: Result, source: Source): void {
  const profiles = uniqueProfiles(result.profiles, source);
  for (const [index, row] of result.rows.entries()) {
    const at = `/rows/${index}`;
    if (row.profile !== null && !profiles.has(row.profile))
      throw issue(source, `${at}/profile`, "Profil unbekannt");
    if (
      row.supersededBy !== null &&
      (row.supersededBy <= row.attempt ||
        !result.rows.some(
          (other) =>
            other.id === row.id &&
            other.kind === row.kind &&
            other.profile === row.profile &&
            other.attempt === row.supersededBy,
        ))
    ) {
      throw issue(source, `${at}/supersededBy`, "Ersatzversuch fehlt");
    }
    const live = row.kind !== "structure" && row.basis !== "structure";
    if (
      live &&
      (row.status === "pass" || row.status === "fail") &&
      (row.profile === null || !row.evidence.length || row.turn === null)
    ) {
      throw issue(source, at, "Live-Befund ohne Profil oder Beleg");
    }
  }
}
