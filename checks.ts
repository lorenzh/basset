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
  if (!checks) return;
  if (
    checks.contains?.some((s) => !text.includes(s)) ||
    checks.excludes?.some((s) => text.includes(s))
  )
    return "fail";
  return "pass";
}
