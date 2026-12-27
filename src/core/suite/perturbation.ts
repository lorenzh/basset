import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { posix } from "node:path";
import { isSafe } from "../paths.ts";

const tags = [
  "html",
  "body",
  "main",
  "header",
  "footer",
  "nav",
  "section",
  "form",
] as const;
const properties = [
  "width",
  "height",
  "min-width",
  "min-height",
  "max-width",
  "max-height",
  "padding",
  "margin",
  "gap",
] as const;
export type Perturbation = {
  selector: (typeof tags)[number];
  property: (typeof properties)[number];
  value: string;
  important: boolean;
};

/** A single sizing declaration, never arbitrary style or script text. */
export function ruleFor(value: unknown) {
  const v = value as Perturbation;
  if (
    !v ||
    typeof v !== "object" ||
    Object.keys(v).sort().join() !== "important,property,selector,value" ||
    !tags.includes(v.selector) ||
    !properties.includes(v.property) ||
    typeof v.value !== "string" ||
    !/^[1-9][0-9]{0,3}(?:px|rem|em|%)$/.test(v.value) ||
    typeof v.important !== "boolean"
  )
    throw Error("Invalid layout perturbation");
  return (
    v.selector +
    "{" +
    v.property +
    ":" +
    v.value +
    (v.important ? "!important" : "") +
    "}"
  );
}

function elements(html: string) {
  const nodes: Html.Element[] = [];
  const queue: Html.Node[] = [parse(html, { sourceCodeLocationInfo: true })];
  while (queue.length) {
    const item = queue.pop()!;
    if ("tagName" in item) nodes.push(item);
    if ("childNodes" in item)
      for (const child of item.childNodes) queue.push(child);
  }
  return nodes;
}
function attr(el: Html.Element, key: string) {
  return el.attrs.find((a) => a.name === key)?.value;
}
export class LayoutError extends Error {
  constructor(
    public readonly code:
      | "layout-page-missing"
      | "layout-page-ambiguous"
      | "layout-page-unsafe"
      | "layout-base-unsupported"
      | "layout-head-missing"
      | "layout-sheets-ambiguous"
      | "layout-sheet-unsupported"
      | "layout-sheet-missing"
      | "layout-already-present"
      | "layout-source-limit"
      | "layout-preflight-unsafe"
      | "layout-preflight-changed"
      | "layout-intent-failed"
      | "layout-replacement-failed"
      | "layout-verification-failed",
  ) {
    super(code);
  }
}

/** Use the parsed stylesheet reference or an explicit head end tag. Never
 * reserialize the document. Resolve relative to the captured index file. */
export function layoutChange(
  files: Record<string, string>,
  fixture: Perturbation,
) {
  const css = ruleFor(fixture);
  const pages = Object.keys(files).filter((p) =>
    /(?:^|\/)index\.html$/i.test(p),
  );
  if (!pages.length) throw new LayoutError("layout-page-missing");
  if (pages.length !== 1) throw new LayoutError("layout-page-ambiguous");
  if (!isSafe(pages[0])) throw new LayoutError("layout-page-unsafe");
  const page = pages[0],
    html = files[page];
  const bom = html.startsWith("\ufeff") ? 1 : 0;
  const nodes = elements(html.slice(bom));
  if (nodes.some((n) => n.tagName === "base"))
    throw new LayoutError("layout-base-unsupported");
  const sheets = nodes.filter(
    (n) =>
      n.tagName === "link" &&
      attr(n, "rel")?.toLowerCase().split(/\s+/).includes("stylesheet"),
  );
  if (!sheets.length) {
    const location = nodes.find((n) => n.tagName === "head")?.sourceCodeLocation
      ?.endTag?.startOffset;
    if (location === undefined) throw new LayoutError("layout-head-missing");
    if (html.includes(css)) throw new LayoutError("layout-already-present");
    const offset = location + bom;
    return {
      path: page,
      original: html,
      changed:
        html.slice(0, offset) +
        "<style>" +
        css +
        "</style>" +
        html.slice(offset),
      mode: "inline",
    };
  }
  if (sheets.length !== 1) throw new LayoutError("layout-sheets-ambiguous");
  const link = sheets[0];
  if (
    ["disabled", "integrity"].some((a) => attr(link, a) !== undefined) ||
    !["", "all", "screen"].includes(
      (attr(link, "media") ?? "").trim().toLowerCase(),
    )
  )
    throw new LayoutError("layout-sheet-unsupported");
  const path = (attr(link, "href") ?? "")
    .split(/[?#]/)[0]
    .replace(/^(\.\/|\/)/, "");
  if (!isSafe(path) || !/\.css$/i.test(path))
    throw new LayoutError("layout-sheet-unsupported");
  const file = posix.join(posix.dirname(page), path);
  if (!Object.hasOwn(files, file))
    throw new LayoutError("layout-sheet-missing");
  if (files[file].includes(css))
    throw new LayoutError("layout-already-present");
  return {
    path: file,
    original: files[file],
    changed: files[file] + "\n" + css + "\n",
    mode: "stylesheet",
  };
}
