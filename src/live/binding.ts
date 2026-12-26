import type { SessionConfigOption } from "@agentclientprotocol/sdk";

export type Setting = "model" | "effort";
type Options = SessionConfigOption[] | null | undefined;
type Select = Extract<SessionConfigOption, { type: "select" }>;

const known: Record<Setting, { category: string; ids: string[] }> = {
  model: { category: "model", ids: ["model"] },
  effort: { category: "thought_level", ids: ["effort", "reasoning_effort"] },
};

/** Exact option ids from a declaration. Null means there is no such option. */
export type OptionIds = Record<Setting, string | null>;

/**
 * Finds the one selector for a setting. An ambiguous match counts as none.
 * With declared ids, only an exact id counts and categories are ignored.
 */
export function selector(
  options: Options,
  setting: Setting,
  declared?: OptionIds,
): Select | undefined {
  const { category, ids } = known[setting];
  const matches = (options ?? [])
    .filter((o): o is Select => o.type === "select")
    .filter((o) =>
      declared
        ? o.id === declared[setting]
        : o.category === category || ids.includes(o.id),
    );
  if (declared) return matches.length === 1 ? matches[0] : undefined;
  // Categories are display hints, so a known id settles several matches.
  const found =
    matches.length > 1 ? matches.filter((o) => ids.includes(o.id)) : matches;
  return found.length === 1 ? found[0] : undefined;
}

/** Names the first setting whose reported value differs from the wanted one. */
export function mismatch(
  options: Options,
  wanted: Record<Setting, string>,
  declared?: OptionIds,
): Setting | undefined {
  return (["model", "effort"] as const).find(
    (setting) =>
      declared?.[setting] !== null &&
      selector(options, setting, declared)?.currentValue !== wanted[setting],
  );
}

/**
 * Reads the model ids an adapter reported for one turn. `complete` is false if
 * the report is missing or has an entry without a model id.
 */
export function reportedModels(
  meta: Record<string, unknown> | null | undefined,
): { models: string[]; complete: boolean } {
  const quota = meta?.quota as { model_usage?: unknown } | null | undefined;
  const usage = quota?.model_usage;
  const entries: unknown[] = Array.isArray(usage) ? usage : [];
  const ids = entries
    .map((entry) => (entry as { model?: unknown } | null)?.model)
    .filter((id): id is string => typeof id === "string" && !!id.trim());
  return {
    models: [...new Set(ids)].sort(),
    complete: ids.length > 0 && ids.length === entries.length,
  };
}
