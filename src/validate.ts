import { parse } from "yaml";
import { catalog, local } from "./plan.ts";
import { resolve } from "node:path";
export function frontmatter(name: string, source: string) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(source);
  if (!header || !source.slice(header[0].length).trim())
    throw Error("Missing header or instructions for " + name);
  const data = parse(header[1], { maxAliasCount: 0 });
  if (
    data?.name !== name ||
    typeof data.description !== "string" ||
    !data.description.trim()
  )
    throw Error("Invalid name or description for " + name);
  return data.description as string;
}
export function validateRepo(path: string) {
  const root = resolve(path),
    suites = catalog(root, (d) => {
      if (d.level !== "error")
        console.error(d.level + " " + d.path + " " + d.message);
    });
  let total = 0;
  for (const [name, s] of suites) {
    frontmatter(name, local(root, s.dir + "/SKILL.md"));
    total += s.cases.length;
  }
  console.log(suites.size + " skills, " + total + " cases validated");
}
