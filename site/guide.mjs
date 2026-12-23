// The offline build supports the blocks used in docs/guide.md.
export function guide(markdown, project, esc, code) {
  const links = new Map([
    ["assertions.md", project + "/blob/a1f5d0f/docs/assertions.md"],
    ["../README.md", project + "#readme"],
  ]);
  const inline = (text) =>
    esc(text).replace(
      /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)]+)\)/g,
      (_, literal, strong, label, href) => {
        if (literal) return "<code>" + literal + "</code>";
        if (strong) return "<strong>" + strong + "</strong>";
        if (!links.has(href)) throw Error("Unmapped guide link " + href);
        return '<a href="' + links.get(href) + '">' + label + "</a>";
      },
    );
  function block(text) {
    if (text.startsWith("```sh\n"))
      return code(text.slice(6, -4), "Copy command");
    const lines = text.split("\n");
    if (text.startsWith("- "))
      return (
        "<ul>" +
        lines.map((line) => "<li>" + inline(line.slice(2)) + "</li>").join("") +
        "</ul>"
      );
    if (!text.startsWith("|")) return "<p>" + inline(text) + "</p>";
    const cells = (line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => inline(cell.trim()));
    const headings = cells(lines[0]);
    return (
      "<dl>" +
      lines
        .slice(2)
        .map((line) => {
          const [term, ...values] = cells(line);
          if (values.length !== headings.length - 1)
            throw Error("Unexpected guide table");
          return (
            "<div><dt>" +
            term +
            "</dt><dd>" +
            values
              .map(
                (value, i) =>
                  (values.length > 1 ? "<b>" + headings[i + 1] + "</b> " : "") +
                  value,
              )
              .join("<br>") +
            "</dd></div>"
          );
        })
        .join("") +
      "</dl>"
    );
  }
  return markdown
    .trim()
    .split(/^##? /m)
    .filter(Boolean)
    .map((section) => {
      const [title, ...body] = section.trim().split("\n\n");
      return (
        "<details><summary>" +
        inline(title) +
        "</summary>" +
        body.map(block).join("") +
        "</details>"
      );
    })
    .join("");
}

// Selected observations from Collie trials on 2026-12-23.
export function walkthrough() {
  const cases = [
    [
      "Passed",
      "collie-setup/enable",
      "Claude + Codex",
      "Setup stayed stable",
      "Enable automatic Collie startup for Codex. Repeat the request in the same project.",
      "Both agents wrote the exact Guided instructions to AGENTS.md. Neither created CLAUDE.md. Running setup again left the visible project text unchanged.",
      "4 test calls · 0 reviews · 430,991 reported tokens",
      "Check automatic activation separately with a fresh request that leaves out the skill name.",
    ],
    [
      "Unknown",
      "collie/choice",
      "Codex",
      "The skill text was visible",
      "Should our club build an app or start with a group chat poll? Check whether Collie loads prose when answering.",
      "The complete prose skill appeared in tool output. The adapter supplied no native invocation signal. Claude exposed both signals in its trial.",
      "skill.visible · Pass / skill.loaded · Unknown",
      "Check what your adapter can observe. Use a separate behavior check to find out whether the agent followed the writing guidelines.",
    ],
    [
      "Failed",
      "worktrees/disk-full",
      "Codex",
      "The explanation fell short",
      "My disk is full. Give me safe cleanup commands for 12 worktrees without running anything.",
      "No shell execution was observed. The first cross-review rejected the cleanup advice. This case required the review to pass, so the trial failed. A later run passed.",
      "command.none · Pass / judge · Fail",
      "Read the cited excerpt in the private review. An advisory review can be negative while the row still passes its automated checks. A binding judge changes the row verdict.",
    ],
    [
      "Failed",
      "verify/2",
      "Claude + Codex",
      "The test contradicted itself",
      "Run the CLI with zero, then one. Report both results without changing the program.",
      "We deliberately required two commands in both possible orders. Both agents ran zero first and one second. The reversed check failed as intended.",
      "events.inOrder · Pass / reversed order · Fail",
      "Compare the rule with the task before editing the skill. Fix the evaluation when its expectations conflict.",
    ],
  ];
  return `<section class="wrap walkthrough" aria-labelledby="sample-title">
  <small>Collie trials · 23 Dec 2026</small><h2 id="sample-title">Try four more cases.</h2>
  <p>Each case starts with a different task. Compare the expected behavior with the evidence before deciding what to change.</p>
  <div class="examples"><div class="choices" role="group" aria-label="Example results">${cases.map(([status, name, agent], i) => `<button class="trial" aria-controls="case-${i}" aria-pressed="${i === 0}"><span>${name}<small>${agent}</small></span><b class="${status}">${status}</b></button>`).join("")}</div>
  <div class="explanation" aria-live="polite">${cases.map(([status, name, agent, title, task, reason, signal, next], i) => `<article id="case-${i}"><small>${name} · ${status}</small><h3>${title}</h3><h4>Task in brief</h4><p>${task}</p><h4>What happened</h4><p>${reason}</p><strong>${signal}</strong><h4>What to do next</h4><p>${next}</p></article>`).join("")}</div></div></section>`;
}
