import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { schemas, definitions } from "./html.mjs";
import { modules } from "./modules.mjs";
import { planFields, rowFields } from "./outputs.mjs";
import { oldCases, oldResults, oldConfig } from "./legacy.mjs";
import { suiteFields } from "./settings.mjs";
const groups = [
  ...suiteFields,
  ...modules,
  ...planFields,
  ...rowFields,
  ...oldCases,
  ...oldConfig,
  ...oldResults,
];
const folder = new URL("../../../schema/", import.meta.url);
export function checkCoverage() {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  ajv.addFormat("date-time", (value) => Number.isFinite(Date.parse(value)));
  const files = readdirSync(folder)
    .filter((s) => s.endsWith(".schema.json"))
    .sort();
  assert.deepEqual(
    files,
    Object.keys(schemas)
      .map((n) => n + ".schema.json")
      .sort(),
    "Document every schema",
  );
  const expected = [],
    actual = [],
    defs = [];
  function inventory(name, pointer, value) {
    if (value.properties)
      for (const [key, child] of Object.entries(value.properties)) {
        const ptr = pointer + "/properties/" + key;
        expected.push(name + ptr);
        inventory(name, ptr, child);
      }
    for (const [key, child] of Object.entries(value.$defs ?? {})) {
      defs.push(key);
      inventory(name, pointer + "/$defs/" + key, child);
    }
    if (value.allOf)
      for (const [i, child] of value.allOf.entries())
        if (child.properties) inventory(name, pointer + "/allOf/" + i, child);
    if (value.items) inventory(name, pointer + "/items", value.items);
    for (const op of ["oneOf", "anyOf"])
      value[op]?.forEach((v, i) =>
        inventory(name, pointer + "/" + op + "/" + i, v),
      );
  }
  for (const [name, schema] of Object.entries(schemas)) {
    ajv.addSchema(schema, "https://docs.example/" + name);
    inventory(name, "", schema);
  }
  assert.deepEqual(
    defs.sort(),
    Object.keys(definitions).sort(),
    "Update definition links",
  );
  const reporter = schemas.suite.properties.reporters;
  assert.deepEqual(schemas["suite-reporters"].items, reporter.items);
  for (const group of groups) {
    const { schema, pointer, entries, id, aliases } = group;
    const duplicates = [...aliases];
    if (id === "reporter-package") duplicates.push("standalone");
    for (const ptr of [pointer, ...duplicates]) {
      const name = ptr === "standalone" ? "suite-reporters" : schema;
      const base = ptr === "standalone" ? "/items/oneOf/1" : ptr;
      for (const [key, data] of Object.entries(entries)) {
        const path = base + "/properties/" + key;
        const validate = ajv.getSchema(
          "https://docs.example/" + name + "#" + path,
        );
        assert.ok(validate, name + path);
        assert.ok(
          validate(data.sample),
          name + path + " " + ajv.errorsText(validate.errors),
        );
        assert.ok(
          group.html.includes('id="' + id + "-" + key + '"'),
          id + " " + key,
        );
        actual.push(name + path);
      }
    }
  }
  assert.deepEqual(
    actual.sort(),
    expected.sort(),
    "Missing or duplicate reference field",
  );
  return {
    ajv,
    fields: actual.length,
    definitions: defs.length,
    schemas: files.length,
  };
}
