import { readFileSync } from "node:fs";

const [cmd, ...args] = process.argv.slice(2);

async function main() {
  if (cmd === "--version") {
    const manifest = new URL("../package.json", import.meta.url);
    return console.log(JSON.parse(readFileSync(manifest, "utf8")).version);
  }
  if (!cmd || cmd === "--help" || cmd === "help")
    return console.log(`Basset · @losoft/basset
  basset --version
  basset collect expected.json DIRECTORY
  basset init [--root DIR]
  basset run [--dry-run | --live --trusted --use-login] [--root DIR] [--config FILE]
    [--full | --changed-from REF | --changed PATH] [--id ID] [--profile ID] [--repeat N]
    [--previous RESULT] [--reporter console|json|html|junit|ndjson] [--policy FILE] [--out DIR] [--trace FILE]
    [--snapshot FILE --snapshot-sha256 HASH] [--save-snapshot FILE]
    [--image ID --adapter-runtime ID --evaluator ID] [--budget-dir DIR --budget-job ID]
  basset watch [--once] [--root DIR] [--config FILE] [--id ID] [--profile ID]
  basset report result.json [--reporter console|json|html|junit] [--out DIR] [--gate]
  A plain run checks structure and plans live cases. Trust and login are never implicit.
  Repeat --id, --profile or --reporter to select multiple values.`);
  if (cmd === "init" || cmd === "run" || cmd === "watch")
    return (await import("./project.ts")).project(cmd, args);
  if (cmd === "report")
    return (await import("./project.ts")).projectReport(args);
  if (cmd === "collect") {
    if (args.length !== 2)
      throw Error("Usage: basset collect EXPECTED.json DIRECTORY");
    const result = await (
      await import("./ci/collect.ts")
    ).collect(args[0], args[1]);
    console.log(JSON.stringify(result));
    process.exitCode = result.exit;
    return;
  }
  throw Error(`Unknown command: ${cmd}. Run "basset --help" for usage.`);
}

main().catch((e) => {
  console.error(String(e.message).replace(/[\x00-\x1f\x7f-\x9f]/g, " "));
  process.exitCode = 2;
});
