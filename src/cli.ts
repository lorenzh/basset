#!/usr/bin/env node
// Keep static imports out of this file. They would load before the version check.
const found = process.versions.node;
const [major, minor] = found.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 11)) {
  console.error(
    `Basset needs Node.js 22.11.0 or newer to start. Found ${found}.`,
  );
  process.exitCode = 2;
} else {
  import("./cli-core.ts");
}
