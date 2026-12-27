import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
const root = new URL("../", import.meta.url);
export async function declarations() {
  const files = Object.entries(
    JSON.parse(readFileSync(new URL("package.json", root))).exports,
  ).filter(([, v]) => v.types);
  const dist = fileURLToPath(new URL("dist/", root));
  const docs = readdirSync(dist, { recursive: true })
    .filter((k) => k.endsWith(".d.ts"))
    .sort()
    .map((k) => [k, readFileSync(join(dist, k), "utf8")]);
  const api = {};
  for (const [key, file] of files) {
    const runtime = await import(new URL(file.import, root));
    const entry = (api[key.slice(1)] = {});
    for (const name of Object.keys(runtime).sort()) {
      const hits = [];
      for (const [path, src] of docs) {
        for (const [decl] of src.matchAll(
          /^export declare function [^\n]+(?:\n(?:[ \t]+[^\n]+|}[^\n]*))*/gm,
        )) {
          if (!decl.startsWith("export declare function " + name + "("))
            continue;
          if (!decl.endsWith(";")) throw Error("Check declaration for " + name);
          const signature = decl
            .slice("export declare function ".length, -1)
            .replaceAll(/\s+/g, " ")
            .replaceAll(/import\("[^"]+"\)\./g, "");
          hits.push([path, signature]);
        }
        if (src.includes("export declare class " + name + " ")) {
          const body = src
            .split("export declare class " + name + " ")[1]
            .split("\n}")[0];
          const methods = body
            .split("\n")
            .filter((line) =>
              /^    (?:constructor\(|static (?:create|open)\()/.test(line),
            );
          if (!methods.length) throw Error("Check class " + name);
          hits.push([
            path,
            methods
              .map((s) =>
                s
                  .trim()
                  .replace("static ", name + ".")
                  .replace("constructor", "new " + name),
              )
              .join(" "),
          ]);
        }
      }
      for (const [path] of [...hits]) {
        const mod = await import(
          pathToFileURL(join(dist, path.replace(".d.ts", ".js")))
        );
        if (mod[name] !== runtime[name])
          hits.splice(
            hits.findIndex(([p]) => p === path),
            1,
          );
      }
      if (hits.length !== 1)
        throw Error(
          "Ambiguous declaration for " + name + " in " + hits.map(([p]) => p),
        );
      const [path, signature] = hits[0];
      entry[name] = { signature, path: "src/" + path.replace(".d.ts", ".ts") };
    }
  }
  return api;
}
if (
  import.meta.url === pathToFileURL(process.argv[1] ?? "").href &&
  process.argv[2] === "--generate"
) {
  const pretty = JSON.stringify(await declarations(), null, 2) + "\n";
  writeFileSync(
    new URL("site/manual/reference/declarations.json", root),
    pretty,
  );
}
