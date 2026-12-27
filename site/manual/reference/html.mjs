import { readFileSync } from "node:fs";
export const revision = "e594d9002c9237f4fb691f0321c86b21df93a36f";
export const version = "1.0.0-rc.2";
export const link = (path) =>
  "https://github.com/lorenzh/basset/blob/" + revision + "/" + path;
export const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const code = (value) => "<code>" + escape(value) + "</code>";
export const anchor = (url, label) =>
  '<a href="' + escape(url) + '">' + escape(label) + "</a>";
export const block = (language, s) =>
  '<pre><code class="language-' + language + '">' + escape(s) + "</code></pre>";
export const json = (obj) => block("json", JSON.stringify(obj, null, 2));
export const shell = (s) => block("bash", s);
export const table = (headers, rows) =>
  "<table><thead><tr>" +
  headers.map((h) => '<th scope="col">' + escape(h) + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows
    .map(
      ([key, ...cols]) =>
        '<tr><th scope="row">' +
        key +
        "</th>" +
        cols.map((c) => "<td>" + c + "</td>").join("") +
        "</tr>",
    )
    .join("") +
  "</tbody></table>";
export const section = (id, title, body) =>
  '<h2 id="' + id + '">' + escape(title) + "</h2>" + body;
export const page = (slug, title, summary, html, group = "Configuration") => ({
  slug,
  title,
  group,
  summary,
  html,
});
export const reference = (...args) => page(...args, "Reference");

export const schemas = Object.fromEntries(
  [
    "suite",
    "suite-plan",
    "suite-row",
    "suite-reporters",
    "module",
    "config",
    "case",
    "result",
  ].map((name) => [
    name,
    JSON.parse(
      readFileSync(
        new URL("../../../schema/" + name + ".schema.json", import.meta.url),
        "utf8",
      ),
    ),
  ]),
);
export const schemaLink = (name) =>
  anchor(link("schema/" + name + ".schema.json"), name + ".schema.json");
export const source = (name) =>
  "<p>Read " +
  schemaLink(name) +
  " or use " +
  code("@losoft/basset/schema/" + name + ".schema.json") +
  " from the installed package.</p>";
export const definitions = {
  glob: "discovery-patterns",
  Command: "command",
  Project: "project",
  Assertion: "assertion",
  Activation: "expect",
  Structure: "structure",
  ActivationCase: "activation",
  Behavior: "behavior",
  Scenario: "scenario",
  Criterion: "criterion",
};
const constraint = (v, key, prefix, suffix = "") =>
  v[key] === undefined ? "" : prefix + escape(v[key]) + suffix;
function describe(v) {
  if (v.$ref) {
    const n = v.$ref.split("/").pop();
    if (n === "gates") return anchor("#gate-rules", "same list as gates");
    if (!definitions[n]) throw Error("Missing reference " + n);
    return anchor("#" + definitions[n], n);
  }
  if (v.const !== undefined)
    return typeof v.const + " · exactly " + code(JSON.stringify(v.const));
  if (v.enum)
    return typeof v.enum[0] + " · " + v.enum.map((x) => code(x)).join(", ");
  const union = v.anyOf ?? v.oneOf ?? v.allOf;
  const parts = [];
  if (v.type) parts.push([v.type].flat().join(" or "));
  if (v.items) parts.push("of " + describe(v.items));
  if (union && !v.type) {
    const options = union.map(describe).filter(Boolean);
    if (options.length) parts.push(options.join(v.allOf ? " and " : " or "));
  }
  if (v.properties?.source?.const === "file")
    return anchor("#project-criterion", "source set to file");
  const limits = [
    constraint(v, "minimum", "≥ "),
    constraint(v, "maximum", "≤ "),
    constraint(v, "multipleOf", "multiple of "),
    constraint(v, "minLength", "at least ", " characters"),
    constraint(v, "maxLength", "up to ", " characters"),
    constraint(v, "minItems", "minimum ", " items"),
    constraint(v, "maxItems", "up to ", " items"),
    v.uniqueItems ? "unique items" : "",
    v.contains ? "at most one perturbation" : "",
    v.format ? escape(v.format) : "",
  ].filter(Boolean);
  if (v.pattern === "\\S") limits.push("nonblank");
  const pattern =
    v.pattern && v.pattern !== "\\S"
      ? "<details><summary>Pattern</summary>" + code(v.pattern) + "</details>"
      : "";
  return (
    parts.join(" ") +
    (limits.length ? " · " + limits.join(" · ") : "") +
    pattern
  );
}
export const field = (sample, description, otherwise) => ({
  sample,
  description,
  otherwise,
});
export function fields(
  schema,
  pointer,
  id,
  title,
  path,
  notes,
  entries,
  aliases = [],
) {
  const spec = pointer
    .split("/")
    .slice(1)
    .reduce((d, k) => d[k], schemas[schema]);
  const keys = Object.keys(spec.properties);
  for (const k of new Set([...keys, ...Object.keys(entries)])) {
    if (!Object.hasOwn(spec.properties, k) || !Object.hasOwn(entries, k))
      throw Error("Add or remove field " + schema + pointer + "/" + k);
  }
  const rows = keys.map((name) => {
    const def = spec.properties[name];
    const { sample, description, otherwise } = entries[name];
    const required = spec.required?.includes(name) ?? false;
    const label = path ? path + "." + name : name;
    if (sample === undefined || !description || (!required && !otherwise))
      throw Error("Incomplete field " + id + "/" + name);
    const fragment = id + "-" + name;
    const omission = required ? "Required." : "Optional. " + escape(otherwise);
    const example = code(JSON.stringify({ [name]: sample }));
    return (
      '<tr id="' +
      fragment +
      '" data-field="' +
      escape(label) +
      '"><th scope="row">' +
      anchor("#" + fragment, label) +
      "</th><td><p><strong>" +
      omission +
      "</strong> " +
      escape(description) +
      "</p><div>" +
      describe(def) +
      "</div>" +
      example +
      "</td></tr>"
    );
  });
  const body =
    "<p>" +
    notes +
    '</p><table><thead><tr><th scope="col">Field</th><th scope="col">Usage, limits and example</th></tr></thead><tbody>' +
    rows.join("") +
    "</tbody></table>";
  return {
    schema,
    pointer,
    id,
    title,
    path,
    entries,
    aliases,
    html: section(id, title, body),
  };
}
export const render = (groups) => groups.map((g) => g.html).join("");
export const guide =
  "<p>Read each path relative to the named file. Brackets mark a list item. Each JSON example shows one property in its parent object. Start with a complete file before combining fields. Expand a pattern to see its exact regular expression. Unless a section lists a CLI override, edit the file directly.</p>";
