import { parseArgs } from "node:util";
import { checkDirectory } from "../../project-files.ts";
import { Project } from "../paths.ts";
import { parseJson } from "../validate.ts";
export async function isSuite(root: string, config: string) {
  const project = new Project(checkDirectory(root));
  const raw = parseJson(await project.read(config), config).value;
  return (raw as { format?: unknown })?.format === "v1";
}
export async function selectedSuite(args: string[]) {
  const { values } = parseArgs({
    args,
    strict: false,
    options: { root: { type: "string" }, config: { type: "string" } },
  });
  const root = typeof values.root === "string" ? values.root : ".";
  const config =
    typeof values.config === "string" ? values.config : "basset.json";
  try {
    return await isSuite(root, config);
  } catch {
    return false;
  }
}
