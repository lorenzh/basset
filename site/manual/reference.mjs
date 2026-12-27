import {
  reference,
  render,
  guide,
  source,
  section,
  anchor,
} from "./reference/html.mjs";
import { suiteFields, glob } from "./reference/settings.mjs";
import { settingsPages } from "./reference/settings-pages.mjs";
import { moduleHtml } from "./reference/modules.mjs";
import { previous, oldCases } from "./reference/legacy.mjs";
import { outputHtml } from "./reference/outputs.mjs";
import { cliPage, exitPage, envPage } from "./reference/cli.mjs";
import { apiPage } from "./reference/api.mjs";
const configuration = reference(
  "configuration-schema",
  "Configuration Schema",
  "Look up a setting by its full path. The suite file, report data and earlier project format each have a separate contract.",
  section(
    "locations",
    "Choose the right file",
    '<p>Configure a new suite in <a href="@basset-json">basset.json</a>. Use <a href="@test-schema">Test Schema</a> for files in evals/. To inspect a result, jump to the <a href="#report">suite report</a>, <a href="#plan-root">plan</a> or <a href="#rows-root">individual test results</a>. For a project created without --suite, see <a href="#earlier-formats">earlier project files</a>.</p>' +
      guide +
      source("suite") +
      source("suite-reporters"),
  ) +
    render(suiteFields) +
    glob +
    outputHtml +
    previous,
);
const tests = reference(
  "test-schema",
  "Test Schema",
  "Write one JSON file per test. Pick its kind, then add only the fields supported by that module.",
  section(
    "modules",
    "Find the module for a test file",
    "<p>Save a test under <code>evals/</code> as <code>name.test.json</code> or <code>name.spec.json</code>. Start with " +
      ["structure", "activation", "behavior", "scenario"]
        .map((s) => anchor("#" + s, s))
        .join(", ") +
      '. Use the configuration file for <a href="@agent-profiles">profiles</a>, <a href="@variants">variants</a> and <a href="@budgets">budgets</a>. Every test has one unique ID and a relative skill directory. Extra properties are rejected.</p>' +
      guide +
      source("module"),
  ) +
    moduleHtml +
    section(
      "earlier",
      "Earlier case files",
      '<p>Use this section only with the earlier project reader described in <a href="@migration">Migration</a>.</p>' +
        source("case"),
    ) +
    render(oldCases),
);
export function pages() {
  return [
    ...settingsPages,
    cliPage,
    configuration,
    tests,
    apiPage,
    exitPage,
    envPage,
  ];
}
