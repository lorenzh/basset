import type { Event } from "./agent.ts";
export function inspect(e: Event) {
  const title = e.title ?? "";
  const native = /^Load skill: collie:(collie|collie-prose|prose)$/.exec(title);
  const path =
    /^(?:~|\/[^ ]+)\/\.codex\/plugins\/cache\/lorenzh-collie\/collie\/([\w.-]+)\/skills\/development\/(collie|collie-prose|prose)\/SKILL\.md$/;
  const read = e.kind === "read" && /^Read file '([^']+)'$/.exec(title);
  const cmd =
    e.kind === "execute" &&
    /^(?:cat|head -[1-9]\d*) (['"]?)([^\s;&|<>$`'"]+)\1$/.exec(title);
  const file = (read ? read[1] : cmd ? cmd[2] : "").match(path);
  const skill = native?.[1] ?? file?.[2];
  const status =
    e.status === "completed"
      ? "completed"
      : e.status === "failed"
        ? "failed"
        : "unconfirmed";
  return {
    status,
    skill,
    version: file?.[1],
    method: native
      ? "Skill"
      : read && file
        ? "Read"
        : cmd && file
          ? "Shell read command"
          : "Other",
    confirmed: !!skill && status === "completed",
  };
}
export function check(events: Event[], skills: string[]) {
  const evidence = events.flatMap((e) => {
    // Only expand a plain cat command with literal paths. Never execute event text.
    const t = e.title ?? "";
    if (e.kind !== "execute" || !/^cat [a-zA-Z0-9_~./ {},-]+$/.test(t))
      return [inspect(e)];
    const paths = t
      .slice(4)
      .trim()
      .split(/ +/)
      .flatMap((p) => {
        const group = /^([^{}]*)[{]([^{}]+,[^{}]+)[}]([^{}]*)$/.exec(p);
        return group
          ? group[2].split(",").map((part) => group[1] + part + group[3])
          : [p];
      });
    return paths.map((path) => inspect({ ...e, title: "cat " + path }));
  });
  const missing = skills.filter(
    (s) => !evidence.some((e) => e.confirmed && e.skill === s),
  );
  return { evidence, missing };
}
