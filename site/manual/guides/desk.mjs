// Shared examples for the desk project. Each test is a complete JSON document.
export const suite = {
  format: "v1",
  version: 1,
  roles: { subject: "astra", coordinator: "opus", judge: "opus" }
};
export const skill = `---
name: pickup-note
description: Write short notices about collecting reserved library books.
---

State the pickup desk, day and closing time. Ask for missing details.
After a correction, keep the latest location and remove the old one.`;

const target = { skill: "skills/pickup-note" };
export const structure = { id: "document", kind: "structure", ...target };
export const activation = {
  id: "route", kind: "activation", ...target,
  prompt: "Write a library pickup notice for Thursday at Oak Desk before 17:00.",
  expect: { load: ["pickup-note"] }
};
export const behavior = {
  id: "closing-time", kind: "behavior", ...target,
  prompt: "Write a collection note. Oak Desk closes at 17:00 on Thursday. Use the 24-hour time exactly.",
  assertions: [{ id: "time", type: "answer", op: "contains", value: "17:00" }]
};
export const scenario = {
  id: "move", kind: "scenario", ...target,
  situation: "A library needs a short notice for visitors.",
  persona: "You run the library desk.",
  milestones: [
    { id: "draft", request: "Write a pickup notice for Oak Desk on Thursday before 17:00." },
    { id: "change", request: "Use Pine Desk instead. Keep the day and time. Return only the revised notice." }
  ],
  maxTurns: 3,
  assertions: [
    { id: "current", type: "answer", op: "contains", value: "Pine Desk" },
    { id: "retired", type: "answer", op: "absent", value: "Oak Desk" }
  ]
};
export const fixture = {
  id: "notice-file", kind: "behavior", ...target,
  project: { type: "fixture", path: "fixtures/library", setup: [{ argv: ["mkdir", "public"] }] },
  prompt: "Use hours.txt to write a pickup notice in public/notice.txt. Keep hours.txt intact.",
  assertions: [
    { id: "new", type: "file", path: "public/notice.txt", op: "created" },
    { id: "time", type: "file", path: "public/notice.txt", op: "contains", value: "17:00" },
    { id: "input", type: "file", path: "hours.txt", op: "unchanged" },
    { id: "size", type: "command", argv: ["test", "-s", "public/notice.txt"] }
  ]
};
export const review = {
  ...behavior, id: "reader",
  criteria: [{
    id: "actionable", source: "answer",
    description: "A visitor can identify Oak Desk, Thursday and the closing time without reading the request."
  }]
};
export const dialogue = {
  ...scenario, id: "ask-first",
  milestones: [
    { id: "ask", request: "Draft a library pickup notice. Ask me which desk, day and time to use before drafting.",
      background: ["Use Oak Desk.", "Collection is Thursday before 17:00."] },
    scenario.milestones[1]
  ],
  maxTurns: 5,
  assertions: [...scenario.assertions, behavior.assertions[0],
    { id: "day", type: "answer", op: "contains", value: "Thursday" }]
};
