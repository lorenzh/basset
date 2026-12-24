import assert from "node:assert/strict";
import { limit } from "./limit.mjs";
assert.equal(limit(), 10);
assert.equal(limit(0), 0);
assert.equal(limit(3), 3);
