import { group, h, p, desk, code, json, table } from "./common.mjs";
import { structure, activation, behavior, scenario } from "./desk.mjs";

const page = group("Test Modules");
export function example(doc) {
  return [
    p('Save <code>evals/' + doc.id + '.test.json</code> with this content. Replace an earlier example with the same ID in place.'),
    json(doc),
    code("bash", "basset run --dry-run --id " + doc.id)
  ];
}
const fields = kind => p('See the <a href="@test-schema#' + kind + '">complete ' + kind + ' field table</a> for allowed values and constraints.');

export const modules = [
  page("structure", "Structure",
    "Check the skill file, metadata, instructions and local links without starting a model. Use this module first on every new skill.",
    h("document", "Validate one directory"),
    desk(),
    ...example(structure),
    p('Expect <code>PASS</code> and <code>skill-valid</code>. This check runs once, even in a plan for several profiles. It needs no login and executes no linked commands.'),
    h("fix", "Repair a failed check"),
    table(["Symptom", "What to change"],
      ["name-folder-mismatch", 'Use <code>name: pickup-note</code> in a directory called <code>pickup-note</code>.'],
      ["Invalid metadata", "Use a YAML mapping with a unique name and a nonempty string description. Remove duplicate fields and hooks."],
      ["No usable instructions", "Write at least one concrete action in the body. A heading, a placeholder or a link alone is insufficient."],
      ["Unresolved local reference", "Check the link against a regular file in the reviewed skill tree. Avoid symlinks."]),
    p('The content check is a heuristic. To verify that an agent uses the advice, add an <a href="@activation">Activation</a> or <a href="@behavior">Behavior</a> test.'),
    fields("structure")),

  page("activation", "Activation",
    "Check whether one recorded turn includes a successful skill invocation or read. Leave skill names out of the request to measure unaided selection.",
    h("load", "Request a pickup notice"),
    desk(),
    ...example(activation),
    p('Expect one planned session and one turn. The dry run makes no load decision. On a completed live turn, <code>loaded</code> passes this expectation and <code>not-loaded</code> fails it.'),
    h("avoid", "Add a competing skill"),
    p('List extra directories in <code>available</code>. Put unwanted folder names in <code>expect.avoid</code>. A recorded load then fails that expectation. Each name must identify one registered skill and appear on only one side. Comparison variants do not change these registrations.'),
    h("interpret", "Interpret the tool evidence"),
    p('Look for <code>skill-native</code>, <code>skill-content</code> or <code>skill-path</code>. A failed attempt or a path quoted in the answer is insufficient. A missing log or interrupted session prevents grading. Unrecorded activity can escape detection. Check the <a href="@behavior">result</a> separately.'),
    fields("activation")),

  page("behavior", "Behavior",
    "Send one request and check the final answer or workspace. Use an exact assertion when you know what must appear.",
    h("one-turn", "Check the closing time"),
    desk(),
    ...example(behavior),
    p('Expect one planned session and one turn. A live answer containing <code>17:00</code> passes <code>time</code>. An answer containing only <code>5 pm</code> fails, even though it describes the same time. The prompt makes the requested notation explicit.'),
    h("limits", "Check the right output"),
    p('This assertion would also pass “Do not arrive at 17:00.” To test usefulness, add a <a href="@criteria">criterion</a>. To test a saved notice, inspect the <a href="@fixtures">file</a> itself. An answer claiming to have written it proves little.'),
    p('Include at least one assertion or review criterion. Every criterion adds work for the judge, with one extra session for the entire review. Use a <a href="@scenario">Scenario</a> for later corrections.'),
    fields("behavior")),

  page("scenario", "Scenario",
    "Change a requirement after the first response and check whether the final result honors the correction.",
    h("correction", "Move the pickup desk"),
    desk(),
    ...example(scenario),
    p('Expect two planned sessions and four to six turns across the subject and coordinator. At completion <code>current</code> requires Pine Desk. <code>retired</code> fails if the old location survives anywhere in the final answer.'),
    h("completion", "Distinguish a correction from an unfinished task"),
    p('The coordinator decides when to release the next request. A question uses part of <code>maxTurns</code>. If the exchange never reaches its end, final checks stay unknown and the judge is skipped. Allow room for replies and inspect the dialogue evidence.'),
    p('The two assertions only cover the location. Add the <a href="@multi-step-scenarios">day, time and clarification facts</a> to test what must stay the same.'),
    fields("scenario"))
];
