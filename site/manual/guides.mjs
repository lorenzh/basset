import { started } from "./guides/started.mjs";
import { concepts } from "./guides/concepts.mjs";
import { modules } from "./guides/modules.mjs";
import { writing } from "./guides/writing.mjs";
import { benchmarks } from "./guides/benchmarks.mjs";
import { reports } from "./guides/reports.mjs";
import { ci } from "./guides/ci.mjs";
import { resources } from "./guides/resources.mjs";

export function pages() {
  return [...started, ...concepts, ...modules, ...writing, ...benchmarks, ...reports, ...ci, ...resources];
}
