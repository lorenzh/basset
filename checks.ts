export type Check = { contains?: string[]; excludes?: string[] };
export function readChecks(input: unknown): Check | undefined {
  if (input === undefined) return;
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    !Object.keys(input).length
  )
    throw Error("Expected non-empty checks");
  for (const [name, items] of Object.entries(input)) {
    if (
      !["contains", "excludes"].includes(name) ||
      !Array.isArray(items) ||
      !items.length ||
      items.some((s) => typeof s !== "string" || !s.trim())
    )
      throw Error("Invalid check " + name);
  }
  return input;
}
export function checkAnswer(text: string, checks?: Check) {
  return evaluate(text, checks)?.verdict;
}
export function evaluate(text: string, checks?: Check) {
  if (!checks) return;
  const failed: string[] = [];
  for (const kind of ["contains", "excludes"] as const)
    checks[kind]?.forEach((term, i) => {
      if (text.includes(term) !== (kind === "contains"))
        failed.push(kind + "[" + i + "]");
    });
  return {
    verdict: failed.length ? ("fail" as const) : ("pass" as const),
    failed,
  };
}
