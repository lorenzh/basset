import { basename } from "node:path";
import { Project, decode } from "../core/paths.ts";
import { scan } from "../core/references.ts";
import { readDocument } from "./document.ts";
import { prepareStructure } from "../workspace/index.ts";
import type { Finding } from "./types.ts";

function report(reason: string | null): Finding[] {
  return [
    {
      id: "structure",
      basis: "structure",
      status: reason ? "fail" : "pass",
      reason: reason ?? "skill-valid",
    },
  ];
}

/** Follow local Markdown links without invoking tools mentioned by a skill. */
export async function checkStructure(
  root: string,
  skill: string,
): Promise<Finding[]> {
  const path = skill + "/SKILL.md";
  try {
    const tree = new Project(root);
    const entry = await tree.probe(path);
    if (entry !== "file")
      return report(
        entry === "missing"
          ? "skill-document-missing"
          : "unsafe-skill-document",
      );
    const material = prepareStructure(root, skill);
    if (!material.inputs.length) return report("unsafe-skill-material");
    const text = decode(await tree.read(path));
    if (text === null || text.includes("\0")) return report("skill-not-text");
    const doc = readDocument(text, basename(skill));
    if (doc.reason) return report(doc.reason);
    for (const input of material.inputs) {
      if (!/\.(md|markdown)$/i.test(input.path)) continue;
      const refs = await scan(tree, input.path, skill);
      if (
        refs.unsafe !== null ||
        [...refs.links, ...refs.folders].some(
          (x) => x !== skill && !x.startsWith(skill + "/"),
        )
      )
        return report("unsafe-skill-reference");
      if (refs.missing.length) return report("missing-skill-reference");
      if (refs.unresolved) return report("unresolved-skill-reference");
    }
    return report(null);
  } catch {
    return report("skill-inspection-failed");
  }
}
