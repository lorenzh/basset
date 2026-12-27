import { isMap, parseDocument } from "yaml";

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LETTER = /\p{L}/u;
const MARKER =
  /^[\s>]*(?:(?:[-*+]|\d{1,9}[.)])(?:\s+|$))*(?:\[[ xX]\](?:\s+|$))?/;
const HEADING = /^#{1,6}(?![#\d])/;
const HTML_HEADING = /<h([1-6])\b[^>]*>[\s\S]*?<\/h\1>/gi;
const COMMENT = /(`[^`]*`)|<!--.*?-->/g;
const TAG = /<\/?\p{L}[^<>]*>/gu;
const TEMPLATE = /\{\{[^{}]*\}\}/g;
const DEFINITION = /^\[[^\]\n]+\]:[ \t]*\S+(?:[ \t]+["'(].*)?$/gm;
const LINK =
  /\[([^[\]\n]*)\](?:\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|\[[^[\]\n]*\])?/g;
const IMAGE = new RegExp(`!${LINK.source}`, "g");
const BARE_URL = /\b(?:https?:\/\/|www\.|mailto:)\S+/gi;
const PLACEHOLDERS = [
  /^[^\p{L}\p{N}]*(?:todo|tbd|tba|fixme|wip|xxx|n\/a|none|placeholder(?: text)?)[^\p{L}\p{N}]*$/iu,
  /^[^\p{L}\p{N}]*(?:coming soon|work in progress|under construction)[^\p{L}\p{N}]*$/iu,
  /^[^\p{L}\p{N}]*to be (?:added|completed|defined|determined|done|written)[^\p{L}\p{N}]*$/iu,
  /^[^\p{L}\p{N}]*(?:see(?: also)?|links?|references?|resources?|and)[^\p{L}\p{N}]*$/iu,
  /^[^\p{L}\p{N}]*(?:add|enter|insert|put|write|your)\b.*\b(?:instructions?|content|text|steps|details|description)\b.*\bhere[^\p{L}\p{N}]*$/iu,
  /^[^\p{L}\p{N}]*(?:todo|tbd|tba|fixme|wip|xxx|placeholder)(?:\([^)]*\))?(?:\s*:|\s+[-–—]\s|\s+(?:add|complete|describe|document|fill|insert|write)\b)/iu,
  /^[^\p{L}\p{N}]*lorem ipsum\b/iu,
  /^\s*[<\[{]+\s*(?:add|describe|enter|insert|replace|your)\b[^>\]}]*[>\]}]+\s*$/iu,
];

function isFiller(text: string): boolean {
  return (
    !LETTER.test(text) || PLACEHOLDERS.some((pattern) => pattern.test(text))
  );
}

/** Returns readable text, or "" when a block holds only links, markup or placeholders. */
function prose(block: string): string {
  const text = [DEFINITION, HTML_HEADING, IMAGE, TAG, TEMPLATE].reduce(
    (rest, pattern) => rest.replace(pattern, " "),
    block,
  );
  const unlinked = text
    .replace(LINK, " ")
    .replace(BARE_URL, " ")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ");
  return isFiller(unlinked)
    ? ""
    : text.replace(LINK, "$1").replace(BARE_URL, " ");
}

/** Wraps each word so phrases can be removed on word boundaries in any script. */
function words(text: string): string {
  const found =
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return found.map((word) => `<${word}>`).join("");
}

export function hasInstructions(
  body: string,
  name: string,
  description: string,
): boolean {
  const kept: string[] = [];
  let block: string[] = [];
  let paragraph = false; // Only plain paragraphs can become underlined headings.
  let comment = false;
  let fence = "";
  const flush = (): void => {
    kept.push(prose(block.join("\n")));
    block = [];
  };
  for (const raw of body.split(/\r\n?|\n/)) {
    if (fence) {
      const code = raw.replace(/^[\s>]+/, "").trimEnd();
      if (
        code.length >= fence.length &&
        code === fence.charAt(0).repeat(code.length)
      )
        fence = "";
      else if (!isFiller(code)) kept.push(code);
      continue;
    }
    const end: number = comment ? raw.indexOf("-->") : -3;
    if (end === -1) continue;
    let line: string = raw.slice(end + 3).replace(COMMENT, "$1");
    const start: number = line
      .replace(/`[^`]*`/g, (code: string) => " ".repeat(code.length))
      .indexOf("<!--");
    comment = start >= 0;
    if (comment) line = line.slice(0, start);
    const content = line.replace(MARKER, "").trim();
    const item = content !== line.trim();
    const underline = /^ {0,3}(?:=+|-+)\s*$/.test(line);
    const opened = /^(`{3,}(?!.*`)|~{3,})/.exec(content)?.[1] ?? "";
    const skipped =
      underline || opened !== "" || content === "" || HEADING.test(content);
    if (underline && paragraph) block = [];
    if (skipped || item) {
      flush();
      paragraph = false;
    }
    fence = opened;
    if (skipped) continue;
    if (block.length === 0) paragraph = !item;
    block.push(content);
  }
  flush();
  const repeated = [
    description,
    ...description.split(/[.!?]\s+|[。！？\n]/),
    name,
    "name",
    "description",
    "skill",
  ];
  const rest = repeated
    .filter(Boolean)
    .reduce(
      (text, phrase) => text.replaceAll(words(phrase), ""),
      words(kept.join("\n")),
    );
  return LETTER.test(rest);
}

function parseMapping(yaml: string): Record<string, unknown> | string {
  try {
    const parsed = parseDocument(yaml, { logLevel: "error" });
    if (parsed.errors.some((error) => error.code !== "DUPLICATE_KEY"))
      return "yaml-invalid";
    if (parsed.errors.length > 0) return "yaml-duplicate-key";
    return isMap(parsed.contents)
      ? (parsed.toJS() as Record<string, unknown>)
      : "yaml-not-mapping";
  } catch {
    return "yaml-invalid"; // Unresolved aliases and excessive nesting throw.
  }
}

function fieldIssue(value: unknown): "missing" | "empty" | "not-string" {
  if (value === undefined) return "missing";
  return value === null || typeof value === "string" ? "empty" : "not-string";
}

/** Parse only the delimiter lines. Callers must retain the original bytes. */
export function splitFrontmatter(text: string) {
  const source = text.replace(/^\uFEFF/, "");
  const opening = /^---[ \t]*(?:\r?\n|$)/.exec(source);
  if (!opening) return "frontmatter-missing";
  const rest = source.slice(opening[0].length);
  const closing = /(?<=^|\n)---[ \t]*(?:\r?\n|$)/.exec(rest);
  if (!closing) return "frontmatter-unclosed";
  return {
    header: rest.slice(0, closing.index),
    body: rest.slice(closing.index + closing[0].length),
  };
}

/** `name` is the folder name. `body` stays empty until the frontmatter parses as a mapping. */
export function readDocument(
  text: string,
  name: string,
): { reason: string | null; body: string } {
  const split = splitFrontmatter(text);
  if (typeof split === "string") return { reason: split, body: "" };
  const data = parseMapping(split.header);
  if (typeof data === "string") return { reason: data, body: "" };
  const { body } = split;
  const { name: declared, description } = data;
  if (typeof declared !== "string" || !declared.trim())
    return { reason: `name-${fieldIssue(declared)}`, body };
  if (declared.length > 64 || !NAME.test(declared))
    return { reason: "name-invalid", body };
  if (declared !== name) return { reason: "name-folder-mismatch", body };
  if (typeof description !== "string" || !description.trim())
    return { reason: `description-${fieldIssue(description)}`, body };
  if (Object.hasOwn(data, "hooks"))
    return { reason: "hooks-not-allowed", body };
  return {
    reason: hasInstructions(body, declared, description)
      ? null
      : "instructions-empty",
    body,
  };
}
