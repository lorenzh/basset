import { group, h, p, steps, table, sh, json, code } from "./common.mjs";
import { suite, skill, structure } from "./desk.mjs";

const page = group("Getting Started");

export const started = [
  page("introduction", "Introduction",
    "Basset tests agent skills. You can check a skill file locally, then measure what an agent reads, says or changes on a specific task.",
    h("paths", "Choose a starting point"),
    table(["Your question", "Start here"],
      ["What can I try without a login?", '<a href="@installation">Install RC2</a> and <a href="@quick-start">open a first report</a>.'],
      ["How do I test my own skill?", '<a href="@test-your-first-skill">Build a small suite</a> around one SKILL.md file.'],
      ["Which settings can I change?", '<a href="@basset-json">basset.json</a>, <a href="@configuration-schema">field reference</a> and <a href="@cli">CLI flags</a>.'],
      ["Did the agent open the skill?", '<a href="@activation">Check recorded loads</a> on one turn.'],
      ["Did it produce a better result?", '<a href="@comparing-skills">Compare versions</a> on the same inputs.'],
      ["Can I use a result in CI?", '<a href="@github-actions">Plan a pull request</a> and <a href="@exit-codes">interpret the exit code</a>.']),
    h("formats", "Identify your project"),
    p('For a new project, use <code>basset init --suite</code>. A suite has <code>"format": "v1"</code> in <code>basset.json</code>. These guides use suites unless a section says otherwise.'),
    p('Plain <code>basset init</code> creates the earlier six-case project. It still works in RC2. See <a href="@migration">Migration</a> before moving an existing project or reusing its reports.'),
    h("limits", "Decide what counts as evidence"),
    p('A local pass confirms that Basset could check the skill document. A planned agent task gives you a cost estimate in sessions and turns. To make a claim about agent behavior, you need a completed observation and a check that distinguishes a good result from a bad one. See <a href="@evidence-and-evaluation">Evidence and evaluation</a>.')),

  page("installation", "Installation",
    "Install Basset 1.0.0-rc.2 in a temporary directory, verify the version and keep the command available for the examples.",
    h("requirements", "Check your tools"),
    p('Use Bash, npm and Node.js 22.11.0 or newer for the installed CLI. Building from source needs Node.js 24.12 or newer. The first examples require no provider account.'),
    sh`node --version
npm --version`,
    h("temporary", "Install the exact candidate"),
    p('Keep this shell open. The commands add a temporary directory to this shell’s search path. They leave your global packages alone.'),
    sh`tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund \
  --save-exact @losoft/basset@1.0.0-rc.2
export PATH="$tools/node_modules/.bin:$PATH"
basset --version
basset --help`,
    p('Expect <code>1.0.0-rc.2</code> and a list of commands. If a different version appears, check <code>type -a basset</code> for a shell function or a second installation. The <code>rc</code> tag moves with releases. At the RC2 release, <code>latest</code> points to 0.8.0.'),
    h("permanent", "Keep a project installation"),
    p('For a repository with an existing package.json, install the same version as a development dependency. Commit the lockfile. Use the local binary in npm scripts.'),
    sh`npm install --save-dev --save-exact --ignore-scripts @losoft/basset@1.0.0-rc.2
./node_modules/.bin/basset --version`,
    p('The <a href="@quick-start">Quick Start</a> uses the temporary installation. The <a href="@agents-and-acp">live runner</a> has additional platform and login requirements.')),

  page("quick-start", "Quick Start",
    "Create a sample suite, run the file check and open the HTML report. You can do all three offline after installation.",
    h("initialize", "Create the starter"),
    p('Use the Bash shell from <a href="@installation">Installation</a>. Keep this example separate from your own skill project.'),
    sh`mkdir "$tools/starter"
cd "$tools/starter"
basset init --suite`,
    p('In an empty directory RC2 creates 11 files. The starter compares versions of a handoff skill. It includes four tests, two profiles, several skill combinations and an example reporter. Existing files are left untouched.'),
    h("run", "Check the document and plan the rest"),
    sh`basset run --dry-run --full --reporter console --reporter json --out reports/plan
basset report reports/plan/result.json --reporter html --out reports/view`,
    p('Open <code>reports/view/report.html</code>. Look for <code>document</code> and its <code>pass</code> finding. The other rows describe future work.'),
    table(["Unchanged RC2 starter", "Expected observation"],
      ["37 test rows", "One structure pass and 36 skipped agent rows"],
      ["84 sessions, 116–212 turns", "Estimated for a complete live run"],
      ["0 recorded sessions", "No model was called"],
      ["Exit 0", "The local check passed and the quality gate is planned"]),
    h("narrow", "Inspect just one test"),
    sh`basset run --id note --profile astra --variant candidate --repeat 1 --dry-run`,
    p('This plan needs two sessions, one for the answer and one for the requested review. Use a new directory for each file export. To continue, <a href="@reading-reports">read the result</a> or <a href="@test-your-first-skill">write your own test</a>.')),

  page("test-your-first-skill", "Test your first skill",
    "Write one library skill, run a local check and see a controlled failure. The later module guides use this desk project.",
    h("create", "Create a separate project"),
    p('Use the temporary <a href="@installation">installation</a>. This exercise only writes files in a new directory.'),
    sh`mkdir "$tools/desk"
cd "$tools/desk"
mkdir -p skills/pickup-note evals`,
    p('Save the following as <code>basset.json</code>. The subject writes the notice. The two support roles are available for later examples. Structure needs no profile.'),
    json(suite),
    h("skill", "Write the instructions"),
    p('Save this text as <code>skills/pickup-note/SKILL.md</code>. The YAML name must match the directory name. Use public, fictional details.'),
    code("markdown", skill),
    h("test", "Describe the expected check"),
    p('Save this complete JSON file as <code>evals/document.test.json</code>. Basset discovers the file by its name.'),
    json(structure),
    sh`basset run --dry-run --id document`,
    p('The result should contain <code>PASS</code> and <code>skill-valid</code>. No agent has written a notice yet.'),
    h("break", "Prove the test can fail"),
    steps('In the new SKILL.md, change only <code>name: pickup-note</code> to <code>name: wrong-name</code>.',
      'Repeat the command. Expect <code>name-folder-mismatch</code> and exit 1.',
      'Restore <code>pickup-note</code> and run it again. The same check should pass.'),
    p('Next, <a href="@activation">check skill selection</a> or <a href="@behavior">test the contents of an answer</a>. For your own skill, adjust the directory and the test’s <code>skill</code> together.')),

  page("project-structure", "Project structure",
    "Keep instructions, test definitions, input files and generated results in distinct directories.",
    h("tree", "Follow a file through the project"),
    p('The <a href="@test-your-first-skill">desk project</a> starts with three files. The fixture and report appear in the <a href="@examples">complete exercise</a>.'),
    code("text", `desk/
  basset.json
  skills/pickup-note/SKILL.md
  evals/document.test.json
  fixtures/library/hours.txt
  reports/all/result.json`),
    table(["Location", "Purpose"],
      ["basset.json", 'Select tests, roles, variants, budgets and gates. See <a href="@basset-json">configuration</a>.'],
      ["skills/", 'Store one named directory per skill. A test points to the directory containing <code>SKILL.md</code>.'],
      ["evals/", 'Put one JSON test in each matching file. See <a href="@test-discovery">discovery</a>.'],
      ["fixtures/", 'Stage selected starting files into a <a href="@fixtures">fresh workspace</a>.'],
      ["reports/", 'Keep generated files outside the search paths and inspect them before sharing.']),
    h("root", "Resolve paths from the project root"),
    p('When the shell is outside the project, point <code>--root</code> at the directory containing the files. A nested <code>--config</code> changes which config Basset reads. Suite input paths still start at the project root.'),
    sh`basset run --root "$tools/desk" --config basset.json --id document --dry-run`,
    p('The starter uses an explicit list under <code>tests/</code>. The desk project uses discovery under <code>evals/</code>. Dropping a file into either directory only works when the suite selects it.'))
];
