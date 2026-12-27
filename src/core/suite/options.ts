import { basename, join } from "node:path";
import { lstat, opendir } from "node:fs/promises";
import type { Profile } from "../types.ts";
import type { Project } from "../paths.ts";
import type { SuiteConfig } from "./api.ts";
import type { Variant } from "./types.ts";

const presets = new Map<string, Profile>([
  [
    "opus",
    {
      id: "opus",
      adapter: "claude-agent-acp@0.119.2",
      model: "claude-opus-5-6",
      effort: "medium",
      isolation: "local-box",
    },
  ],
  [
    "astra",
    {
      id: "astra",
      adapter: "codex-acp@2.17.0",
      model: "gpt-6.3-astra",
      effort: "xhigh",
      isolation: "local-box",
    },
  ],
]);

async function stack(project: Project, root: string) {
  const paths: string[] = [];
  const names = new Set<string>();
  let entries = 0;
  if (
    root.toLowerCase().split("/").includes("node_modules") ||
    (await project.entry(root)) !== "directory"
  )
    throw Error("skillsFrom needs a safe project directory");
  async function visit(dir: string, depth: number, inside: boolean) {
    if (depth > 32 || dir.length > 1024)
      throw Error("skillsFrom exceeds the directory limit");
    const hasSkill = (await project.entry(dir + "/SKILL.md")) === "file";
    if (hasSkill) {
      const name = basename(dir).toLowerCase();
      if (inside || names.has(name))
        throw Error("Nested or duplicate skill folder in skillsFrom");
      names.add(name);
      paths.push(dir);
      if (paths.length > 64) throw Error("skillsFrom supports up to 64 skills");
    }
    const list = await opendir(join(project.root, dir)).catch(() => {
      throw Error("Cannot read skillsFrom directory");
    });
    const children: string[] = [];
    for await (const entry of list) {
      if (++entries > 10000) throw Error("skillsFrom exceeds 10,000 entries");
      if (entry.name.toLowerCase() === "node_modules")
        throw Error("Dependencies are not allowed in skillsFrom");
      const path = dir + "/" + entry.name;
      const kind = await project.entry(path);
      if (kind === "directory") children.push(path);
      else if (
        kind !== "file" ||
        (await lstat(join(project.root, path))).nlink !== 1
      )
        throw Error("skillsFrom requires regular files with no links");
    }
    for (const child of children.sort())
      await visit(child, depth + 1, inside || hasSkill);
  }
  await visit(root, 1, false);
  if (!paths.length) throw Error("No SKILL.md found in skillsFrom");
  return paths.sort();
}

export async function resolveOptions(source: SuiteConfig, project: Project) {
  const { variants, ...fields } = source;
  // Keep key order for previously captured explicit suite bindings.
  const cfg: Omit<SuiteConfig, "variants"> & { variants?: Variant[] } = variants
    ? { ...source, variants: [] }
    : fields;
  const defaults: string[] = [];
  if (source.roles) {
    if (source.judge || source.coordinator)
      throw Error("Put coordinator and judge inside roles");
    const profiles = [...(source.profiles ?? [])];
    for (const id of Object.values(source.roles)) {
      if (profiles.some((p) => p.id === id)) continue;
      const def = presets.get(id);
      if (!def) throw Error("Unknown role profile: " + id);
      profiles.push({ ...def });
      defaults.push(id);
    }
    if (profiles.length > 16)
      throw Error("At most 16 profiles including role presets");
    cfg.profiles = profiles;
    cfg.coordinator = source.roles.coordinator;
    cfg.judge = source.roles.judge ?? source.roles.coordinator;
  }
  const roots = new Map<string, string>();
  if (variants) {
    cfg.variants = [];
    const stacks = new Map<string, string[]>();
    for (const v of variants) {
      if (!("skillsFrom" in v)) {
        cfg.variants.push(v);
        continue;
      }
      const { skillsFrom, ...rest } = v;
      if (!stacks.has(skillsFrom))
        stacks.set(skillsFrom, await stack(project, skillsFrom));
      roots.set(v.id, skillsFrom);
      cfg.variants.push({ ...rest, skills: stacks.get(skillsFrom)! });
    }
  }
  return { cfg, roots, defaults };
}
