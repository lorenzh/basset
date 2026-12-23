// The offline build supports the blocks used in docs/guide.md.
export function guide(markdown, project, esc, code) {
  const links = new Map([
    ["assertions.md", project + "/blob/main/docs/assertions.md"],
    ["../README.md", "#docs"],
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
