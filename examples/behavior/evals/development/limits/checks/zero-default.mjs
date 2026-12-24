export * from "./original.mjs";
import { limit as current } from "./original.mjs";
export function limit(value) {
  return value === 0 ? current() : current(value);
}
