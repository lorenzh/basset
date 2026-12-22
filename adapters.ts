import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
export const agents = {
  claude: "claude-agent-acp",
  codex: "codex-acp",
} as const;
export type Agent = string;
export type Command = [string, ...string[]];
export function validAgent(name: string) {
  return typeof name === "string" && /^[a-z][a-z0-9_-]{0,62}$/.test(name);
}
export function adapters(config: unknown = {}) {
  const commands = new Map<Agent, Command>();
  for (const [name, pkg] of Object.entries(agents)) {
    const meta = createRequire(import.meta.url).resolve(
      "@agentclientprotocol/" + pkg + "/package.json",
    );
    commands.set(name, [
      process.execPath,
      resolve(dirname(meta), "dist/index.js"),
    ]);
  }
  if (!config || typeof config !== "object" || Array.isArray(config))
    throw Error("Expected an adapter map");
  for (const [name, argv] of Object.entries(config)) {
    if (
      !validAgent(name) ||
      commands.has(name) ||
      !Array.isArray(argv) ||
      !argv.length ||
      argv.some((x) => typeof x !== "string" || x.includes("\0")) ||
      !argv[0].trim()
    )
      throw Error("Invalid or duplicate ACP adapter: " + name);
    const [exe, ...args] = argv;
    commands.set(name, [exe.includes("/") ? resolve(exe) : exe, ...args]);
  }
  return commands;
}
export function reviewer(name: Agent, selected: Agent[]) {
  if (selected.length === 2) return selected.find((a) => a !== name)!;
  if (selected.length === 1 && Object.hasOwn(agents, name))
    return name === "claude" ? "codex" : "claude";
  throw Error("Select exactly two agents for custom cross-review");
}
