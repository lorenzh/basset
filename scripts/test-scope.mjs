// Guard against accidental test discovery and common live entry points.
// Code review is still required: a source scan cannot establish isolation.
export function validateScope(scope, actual, requested, read) {
  const { structure, live } = scope;
  const classified = [...structure, ...live];
  if (!structure.length || classified.length !== new Set(classified).size)
    throw Error(
      "Expected distinct test files and a non-empty structural suite",
    );
  const present = new Set(actual);
  for (const file of classified) {
    if (!present.has(file)) throw Error("Missing test: " + file);
    present.delete(file);
  }
  if (present.size)
    throw Error("Unclassified test: " + [...present].join(", "));
  for (const file of structure) {
    if (!/^tests\/(?:[\w.-]+\/)*[\w.-]+\.test\.(ts|mjs)$/.test(file))
      throw Error("Invalid structural test name: " + file);
    // The timeout parser reads configuration only. No other export is allowed.
    // Two reviewed helpers in the isolation suite only stage files and check permissions.
    const input = read(file);
    const checked =
      file === "tests/live/structure.test.mjs"
        ? input
            .replace(
              /^import \{ policy, checkReview, completedTurn \} from "\.\.\/\.\.\/dist\/live\/policy\.js";$/m,
              "",
            )
            .replace(
              /^import \{ digest, stage, snapshot \} from "\.\.\/\.\.\/dist\/live\/files\.js";$/m,
              "",
            )
        : input;
    const source = checked.replace(
      /^import \{ sessionRunner \} from "\.\.\/src\/agent\.ts";$/m,
      "",
    );
    if (
      /--(?:live|local|use-login)\b|\/(?:src|dist)\/(?:live\/|agent\.[jt]s)|sessionRunner\s*\([^)]*\)\s*\.run\b/.test(
        source,
      )
    )
      throw Error("Live entry point in a structural test: " + file);
  }
  for (const path of requested)
    if (!structure.includes(path))
      throw Error("Not an approved structural test: " + path);
  return requested.length ? requested : structure;
}
