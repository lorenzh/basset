import { posix } from "node:path";

type Suite = { dir: string; deps: Set<string> };
type Policy = { selfContained?: boolean; allowedExternalSkills?: string[] };
export type Diagnostic = {
  level: "error" | "warning" | "info";
  path: string;
  message: string;
};

// Only interpret inline identifiers in routing instructions as possible
// external skills. Known siblings also participate in incremental invalidation.
export function dependencies(
  suites: Map<string, Suite>,
  resources: Map<string, Record<string, string>>,
  policy: Policy = {},
  report?: (d: Diagnostic) => void,
) {
  if (
    !policy ||
    typeof policy !== "object" ||
    Array.isArray(policy) ||
    Object.keys(policy).some(
      (k) => !["selfContained", "allowedExternalSkills"].includes(k),
    ) ||
    (policy.selfContained !== undefined &&
      typeof policy.selfContained !== "boolean") ||
    (policy.allowedExternalSkills !== undefined &&
      (!Array.isArray(policy.allowedExternalSkills) ||
        policy.allowedExternalSkills.some(
          (s) => typeof s !== "string" || !/^[-\w]+$/.test(s),
        )))
  )
    throw Error("Invalid validation policy");
  const allowed = new Set(policy.allowedExternalSkills);
  const errors: string[] = [];
  function emit(level: Diagnostic["level"], path: string, message: string) {
    if (level === "error") errors.push(path + ": " + message);
    report?.({ level, path, message });
  }
  for (const [id, s] of suites) {
    const files = resources.get(id)!;
    for (const [file, text] of Object.entries(files)) {
      if (!file.endsWith(".md")) continue;
      let fence = "";
      for (const [i, line] of text.split(/\r?\n/).entries()) {
        const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
        if (mark) {
          if (!fence) fence = mark;
          else if (mark.startsWith(fence)) fence = "";
          continue;
        }
        if (fence) continue;
        const path = s.dir + "/" + file + ":" + (i + 1);
        for (const m of line.matchAll(/\]\(([^\s)#?]+)(?:[#?][^)]*)?\)/g)) {
          const ref = m[1];
          if (/^(?:[a-z]+:|\/)/i.test(ref)) continue;
          const target = posix.join(posix.dirname(file), ref);
          if (
            !Object.hasOwn(files, target) &&
            !Object.keys(files).some((f) => f.startsWith(target + "/"))
          )
            emit("error", path, "Missing packaged file " + ref);
        }
        for (const m of line.matchAll(/`([a-z0-9_-]+)`/gi)) {
          const name = m[1];
          if (suites.has(name)) {
            if (name !== id) s.deps.add(name);
            continue;
          }
          const before = line
            .slice(0, m.index)
            .split(/[.!?;]\s+/)
            .pop()!;
          const required = /\bload (?:the )?(?:installed )?(?:skill )?$/i.test(
            before,
          );
          const optional =
            /\b(?:when|if) (?:installed|available|present)\b|\boptional(?:ly)?\b/i.test(
              line,
            );
          const explicit =
            /\bskill\s*$/i.test(before) ||
            /^\s+skill\b/i.test(line.slice(m.index! + m[0].length));
          if (
            !required &&
            !explicit &&
            (!name.includes("-") ||
              !/\b(?:use|load|invoke|call|delegate to|route to)\s+(?:the )?(?:installed )?(?:`[^\n]+?\b(?:or|and)\s+|`[^\n]+?,\s*)?$/i.test(
                before,
              ))
          )
            continue;
          if (allowed.has(name)) {
            emit("info", path, "Declared external skill " + name);
            continue;
          }
          const fallback =
            optional &&
            /\b(?:otherwise|fallback|if unavailable|if missing)\b/i.test(line);
          const level =
            policy.selfContained || ((required || explicit) && !optional)
              ? "error"
              : fallback
                ? "info"
                : "warning";
          emit(
            level,
            path,
            "Unresolved skill " + name + (optional ? " (optional)" : ""),
          );
        }
      }
    }
  }
  if (errors.length) throw Error(errors.join("\n"));
  if (!report) return;
  const seen = new Set<string>(),
    stack: string[] = [];
  let cycles = 0;
  function visit(id: string) {
    if (stack.includes(id)) {
      if (++cycles === 1)
        report?.({
          level: "info",
          path: suites.get(id)!.dir,
          message:
            "Dependency cycle: " +
            [...stack.slice(stack.indexOf(id)), id].join(" -> "),
        });
      return;
    }
    if (seen.has(id)) return;
    seen.add(id);
    stack.push(id);
    for (const dep of suites.get(id)!.deps) visit(dep);
    stack.pop();
  }
  for (const id of suites.keys()) visit(id);
}
