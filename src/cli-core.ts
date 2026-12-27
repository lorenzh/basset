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
  basset run [--config FILE] [--root DIR]  (format "v1", default basset.json)
    Without tests or include, discover evals/**/*.test.json and evals/**/*.spec.json.
    [--full | --incremental | --affected] [--changed-from REF | --changed PATH] [--module NAME]
    [--skill DIR] [--scenario ID] [--variant ID] [--id ID] [--profile ID] [--repeat N]
    [--dry-run | --live --trusted --use-login] [--reporter NAME] [--trust-reporters]
    [--trusted-workflow]  (approved manual GitHub suites only)
    [--out DIR] [--snapshot FILE --snapshot-sha256 HASH] [--save-snapshot FILE]
    [--project-out NEWDIR] [--keep-project-sources] [--private-exercise] [--allow-perturbation]  (private synthetic exercises only)
    [--archive-pdf ABSOLUTE-NEWDIR]  (isolated PDF quarantine, requires --private-exercise)
  basset pdf-archive --entry ABSOLUTE-PRIVATE-DIRECTORY [--confirm DIGEST]
  basset materialize-project --manifest FILE --manifest-sha256 HASH [--approve-source DIGEST] --out NEWDIR
    Repeat --approve-source for every inspected pending source and local PDF.
  basset review-project --manifest FILE --manifest-sha256 HASH [--root DIR] [--config FILE]
    [--approve-source DIGEST]  (repeat for each inspected UI source)
    [--review-file N] [--review-sha256 HASH]  (limited review, 1-based manifest.files indices)
    [--dry-run | --live --trusted --use-login] [--reporter NAME] [--out DIR]
  basset init [--root DIR] [--suite]
  basset run [--dry-run | --live --trusted --use-login] [--root DIR] [--config FILE]
    [--full | --changed-from REF | --changed PATH] [--id ID] [--profile ID] [--repeat N]
    [--previous RESULT] [--reporter console|json|html|junit|ndjson] [--policy FILE] [--out DIR] [--trace FILE]
    [--snapshot FILE --snapshot-sha256 HASH] [--save-snapshot FILE]
    [--image ID --adapter-runtime ID --evaluator ID] [--budget-dir DIR --budget-job ID]
  basset watch [--once] [--root DIR] [--config FILE] [--id ID] [--profile ID]
  basset report result.json [--reporter console|json|html|junit] [--out DIR] [--gate]
  A plain run checks structure and plans live cases. Trust and login are never implicit.
  Suite reporters: console, html, json, junit, ndjson, github or trusted npm packages.
  Repeat --id, --profile or --reporter to select multiple values.`);
  if(cmd==="pdf-archive")return (await import("./core/suite/archive.ts")).pdfArchiveCli(args);
  if (cmd === "materialize-project") return (await import("./core/suite/index.ts")).materializeCli(args);
  if (cmd === "review-project") return (await import("./core/suite/index.ts")).reviewProjectCli(args);
  if (cmd === "run" && await (await import("./core/suite/detect.ts")).selectedSuite(args))
    return (await import("./core/suite/index.ts")).suiteCli(args);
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
