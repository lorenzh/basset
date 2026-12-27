import { inflateSync } from "node:zlib";
import { isHardSecret } from "./source-policy.ts";

/** This profile permits inert retention only. No renderer, interpreter, URL
 * fetcher or attachment handling belongs in the capture path. */
const allowedNames = new Set(
  (
    "Type S CS Group I Transparency Catalog Pages Lang ViewerPreferences DisplayDocTitle Count Kids Page Parent MediaBox Resources Contents Font Subtype Type1 BaseFont Encoding Helvetica Helvetica-Bold Helvetica-Oblique Helvetica-BoldOblique Courier Courier-Bold Times-Roman Times-Bold WinAnsiEncoding XObject Image Width Height ColorSpace DeviceRGB DeviceGray BitsPerComponent Filter FlateDecode Length Title Icon " +
    "Ascent BM CIDFontType2 CIDSystemInfo CIDToGIDMap CapHeight CreationDate Creator DW DescendantFonts Descent Document ExtGState Flags FontBBox FontDescriptor FontFile2 FontName H1 H2 H3 H4 H5 H6 Identity Identity-H ImageB ImageC ImageI ItalicAngle K L LI Lbl Length1 MarkInfo Marked ModDate NonStruct Normal Nums Ordering P PDF ParentTree ParentTreeNextKey Pg ProcSet Producer Registry StemV StructElem StructParents StructTreeRoot Supplement Tabs Text ToUnicode Type0 W ca CA Metadata XML Rotate Info ID Root Size Span Div LBody Sect Part Table TR TD TH Figure MCID TrueType FirstChar LastChar Widths FontFamily StemH"
  ).split(" "),
);
const sensitive =
  /(?:password|passwort|authorization|access[_-]?token|api[_-]?key|client[_-]?secret)\s*[:=]\s*["']?\S{3,}|\/(?:home|Users)\/|[\w.+-]{1,80}@[\w.-]{1,180}\.[A-Za-z]{2,}/i;
function reject(code: string): never {
  throw new Error("pdf-" + code);
}
function inspect(value: string) {
  const text = value.replaceAll("\0", "");
  if (isHardSecret(text) || sensitive.test(text)) reject("restricted-text");
}
const literalEscapes = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["b", "\b"],
  ["f", "\f"],
  ["t", "\t"],
]);
function decodeString(token: string) {
  if (token.startsWith("<")) {
    const digits = token.slice(1, -1).replace(/\s/g, "");
    if (digits.length % 2) reject("text-encoding");
    return Buffer.from(digits, "hex").toString("latin1");
  }
  return token
    .slice(1, -1)
    .replace(/\\([0-7]{1,3}|[\\()nrtfb])/g, (_, s: string) =>
      /^[0-7]/.test(s)
        ? String.fromCharCode(parseInt(s, 8) & 255)
        : (literalEscapes.get(s) ?? s),
    );
}
const quoted =
  /<(?!<)[a-fA-F0-9\s]*>|\((?:[^()\\\x00-\x1f]|\\(?:[0-7]{1,3}|[\\()nrtfb]))*\)/g;
// Only this closed, stream-free form may introduce the five stroke keys.
// A subsequent pass verifies the object's sole role in ExtGState resources.
const strokeName = /^\/(?:LC|LJ|LW|ML|SA)$/;
function strokeState(source: string) {
  const tokens = source.slice(2, -2).replaceAll("/", " /").trim().split(/\s+/);
  if (tokens.length !== 16) reject("stroke-state");
  const fields = new Map<string, string>();
  for (let i = 0; i < tokens.length; i += 2)
    fields.set(tokens[i], tokens[i + 1]);
  const bounded = (name: string, low: number) => {
    const n = fields.get(name) ?? "";
    return (
      /^(?:\d{1,2}(?:\.\d{0,6})?|\.\d{1,6})$/.test(n) &&
      Number(n) >= low &&
      Number(n) <= 64
    );
  };
  if (
    fields.get("/CA") !== "1" ||
    fields.get("/ca") !== "1" ||
    fields.get("/BM") !== "/Normal" ||
    !/^[012]$/.test(fields.get("/LC") ?? "") ||
    !/^[012]$/.test(fields.get("/LJ") ?? "") ||
    !bounded("/LW", 0) ||
    !bounded("/ML", 1) ||
    !/^(?:true|false)$/.test(fields.get("/SA") ?? "")
  )
    reject("stroke-state");
}
function checkStrokeReferences(states: Set<number>, dictionaries: string[]) {
  if (!states.size) return;
  const referenced = new Set<number>();
  for (const dict of dictionaries) {
    const rest = dict.replace(
      /\/ExtGState\s*\{\s*(?:\/G\d{1,4}\s+\d+\s+0\s+R\s*)+\}/g,
      (group) => {
        const names = new Set<string>();
        for (const [, name, n] of group.matchAll(/\/(G\d+)\s+(\d+)\s+0\s+R/g)) {
          if (names.has(name)) reject("stroke-reference");
          names.add(name);
          referenced.add(Number(n));
        }
        return " ";
      },
    );
    for (const [, n] of rest.matchAll(/(\d+)\s+0\s+R\b/g))
      if (states.has(Number(n))) reject("stroke-reference");
  }
  for (const id of states) if (!referenced.has(id)) reject("stroke-reference");
}
function dictionary(value: string, count: number, stroke = false) {
  const decoded: string[] = [];
  const raw = value
    .replace(/\/Type\s*\/Page[ \t]+%[ \t]+\d+[ \t]*(?=\r?\n)/g, "/Type /Page")
    .replace(
      /\(cairo ([\d.]{1,14}) \(https?:\/\/cairographics\.org\/?\)\)/g,
      "(cairo $1)",
    )
    .replace(/<<|>>/g, (t) => (t === "<<" ? "{" : "}"))
    .replace(quoted, (s) => {
      decoded.push(decodeString(s));
      return " null ";
    })
    .replace(
      /\/A\s*\[\s*\{\s*\/O\s*\/List\s*\/ListNumbering\s*\/Decimal\s*\}\s*\]/g,
      " ",
    );
  inspect(decoded.join(""));
  // Only an explicit list attribute is understood. No indirect actions,
  // encoded names, embedded files, forms, scripting, encryption or revisions.
  if (/[^\x09\x0a\x0d\x20-\x7e]|[#%()<>\\]/.test(raw) || /[{}]/.test(value))
    reject("dictionary");
  const token =
    /\s+|[{}\[\]]|\/[a-zA-Z0-9+._-]+|true|false|null|-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)|R\b/y;
  const stack: string[] = [];
  let at = 0;
  while (at < raw.length) {
    token.lastIndex = at;
    const t = token.exec(raw)?.[0];
    if (!t) reject("dictionary");
    at = token.lastIndex;
    if (t === "{" || t === "[") stack.push(t);
    if (
      (t === "}" && stack.pop() !== "{") ||
      (t === "]" && stack.pop() !== "[") ||
      stack.length > 18
    )
      reject("dictionary");
    if (
      t.startsWith("/") &&
      !(stroke && strokeName.test(t)) &&
      !allowedNames.has(t.slice(1)) &&
      !/^\/(?:[FIRGfa][0-9]{1,4}|Im[0-9]{1,4}|f-\d{1,4}-\d{1,4}|[A-Z]{6}\+[A-Za-z0-9_-]{1,64})$/.test(
        t,
      )
    )
      reject("dictionary-name");
  }
  if (stack.length) reject("dictionary");
  for (const [, n, g] of raw.matchAll(/(\d+)\s+(\d+)\s+R\b/g))
    if (Number(g) !== 0 || Number(n) < 1 || Number(n) > count)
      reject("reference");
  return raw;
}
type Obj = { id: number; dict: string; stream?: Buffer };
function objects(text: string) {
  const header =
    /^%PDF-1\.[3-7]\r?\n(?:%[\x80-\xff]{4,8}\r?\n)?(?:%%Invocation: gs [a-zA-Z0-9 .?=_-]{1,180}\r?\n)?/.exec(
      text,
    );
  const end = /\nstartxref\r?\n([0-9]{1,6})\r?\n%%EOF\r?\n?$/.exec(text);
  if (!header || !end) reject("envelope");
  const xref = Number(end[1]);
  const lines = text.slice(xref, end.index).trim().split(/\r?\n/);
  const count = Number(/^0 ([0-9]{1,3})$/.exec(lines[1])?.[1]) - 1;
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    count > 256 ||
    lines[0] !== "xref" ||
    !/^0000000000 65535 f ?$/.test(lines[2]) ||
    lines[count + 3] !== "trailer"
  )
    reject("xref-table");
  const trailer = lines.slice(count + 4).join("\n");
  const allowed =
    /^<<\s*\/Size\s+(\d+)\s*\/Root\s+(\d+)\s+0\s+R(?:\s*\/Info\s+\d+\s+0\s+R)?(?:\s*\/ID\s*\[\s*<[0-9a-f]{32}>\s*<[0-9a-f]{32}>\s*\])?\s*>>$/i.exec(
      trailer,
    );
  if (!allowed || Number(allowed[1]) !== count + 1) reject("trailer");
  const dictionaries = [dictionary(trailer, count)];
  const strokeIds = new Set<number>();
  const offsets = lines
    .slice(3, count + 3)
    .map((line, i) => ({
      id: i + 1,
      at: Number(/^([0-9]{10}) 00000 n ?$/.exec(line)?.[1]),
    }))
    .sort((a, b) => a.at - b.at);
  if (offsets[0].at !== header[0].length) reject("xref-offset");
  const bodies = new Map<number, string>();
  for (const [i, { id, at }] of offsets.entries()) {
    const segment = text.slice(at, offsets[i + 1]?.at ?? xref);
    const opening = new RegExp("^" + id + " 0 obj\\s+").exec(segment);
    const closing = /(?:(?<=>>)|\s+)endobj\s*$/.exec(segment);
    if (!opening || !closing) reject("xref-object");
    bodies.set(id, segment.slice(opening[0].length, closing.index));
  }
  let remaining = 4 * 1024 * 1024;
  const entries: Obj[] = [];
  for (const [id, body] of bodies) {
    if (/^\d{1,7}$/.test(body)) continue;
    const start = /stream\r?\n/.exec(body);
    if (!start && /^\[(?:\s*\d+ 0 R)*\s*\]$/.test(body)) {
      dictionaries.push(dictionary(body, count));
      continue;
    }
    const source = (start ? body.slice(0, start.index) : body).trim();
    if (
      source.length > 65536 ||
      !source.startsWith("<<") ||
      !source.endsWith(">>")
    )
      reject("object-syntax");
    inspect(source);
    const stroke = !start && /\/(?:LC|LJ|LW|ML|SA)\s/.test(source);
    if (stroke) {
      strokeState(source);
      strokeIds.add(id);
    }
    const dict = dictionary(source, count, stroke);
    dictionaries.push(dict);
    if (!start) {
      if (/\/(?:Filter|Length)\b/.test(dict)) reject("unexpected-stream");
      entries.push({ id, dict });
      continue;
    }
    const length = [
      ...dict.matchAll(/\/Length\s+(\d+)(?:\s+0\s+R)?(?=[\s}/])/g),
    ];
    if (length.length !== 1) reject("stream-length");
    const l = length[0],
      size = Number(l[0].endsWith("R") ? bodies.get(Number(l[1])) : l[1]);
    const offset = start.index + start[0].length;
    if (
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      !/^(?:\r?\n)?endstream$/.test(body.slice(offset + size))
    )
      reject("stream-length");
    const raw = Buffer.from(body.slice(offset, offset + size), "latin1");
    let stream: Buffer = raw;
    if (/\/Filter\b/.test(dict)) {
      if (
        !/\/Filter\s*\/FlateDecode\b/.test(dict) ||
        dict.match(/\/Filter\b/g)?.length !== 1
      )
        reject("filter");
      try {
        const result = inflateSync(raw, {
          info: true,
          maxOutputLength: remaining,
        }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        if (result.engine.bytesWritten !== raw.length)
          reject("compressed-tail");
        stream = result.buffer;
      } catch {
        reject("compression");
      }
    }
    if (!stream.length || (remaining -= stream.length) < 0)
      reject("decoded-size");
    entries.push({ id, dict, stream });
  }
  if (
    !entries.some(
      (o) => o.id === Number(allowed[2]) && /\/Type\s*\/Catalog\b/.test(o.dict),
    ) ||
    !entries.some((o) => /\/Type\s*\/Page\b/.test(o.dict))
  )
    reject("page-tree");
  checkStrokeReferences(strokeIds, dictionaries);
  return entries;
}
function cmap(data: string) {
  const lookup = new Map<number, string>();
  if (
    !/^\/CIDInit\b/.test(data) ||
    !data.includes("endcmap") ||
    /[^a-zA-Z0-9\s\/<>()-]/.test(data)
  )
    reject("character-map");
  const width = /<00>\s+<ff>/i.test(data) ? 1 : 2;
  for (const m of data.matchAll(
    /beginbf(char|range)\s+([\s\S]*?)\s+endbf\1/g,
  )) {
    for (const line of m[2].trim().split(/\r?\n/)) {
      if (!/^\s*(?:<[0-9A-Fa-f]{2,4}>\s*){2,3}$/.test(line))
        reject("character-map");
      const [a, b, c] = [...line.matchAll(/<(\w+)>/g)].map((v) =>
        parseInt(v[1], 16),
      );
      if ((m[1] === "range") !== (c !== undefined)) reject("character-map");
      const hi = c === undefined ? a : b;
      if (hi < a || hi - a > 2048) reject("character-map");
      for (let i = a; i <= hi; i++) {
        if (lookup.size >= 8192 || lookup.has(i)) reject("character-map");
        lookup.set(i, String.fromCharCode((c ?? b) + i - a));
      }
    }
  }
  if (!lookup.size) reject("character-map");
  return { lookup, width };
}
function contents(all: Obj[]) {
  const maps = new Map<number, ReturnType<typeof cmap>>();
  const visible: string[] = [];
  const accessible: string[] = [];
  function record(text: string, replacement = text) {
    visible.push(text);
    accessible.push(replacement);
  }
  const body: string[] = [];
  let pages = 0;
  for (const { id, stream, dict } of all) {
    if (!stream) continue;
    const text = stream.toString("latin1");
    inspect(text);
    if (
      /\/(?:JS|JavaScript|Launch|EmbeddedFile|OpenAction|Encrypt|AcroForm|ObjStm|XRef|Filespec|AA)\b|%PDF-|%%EOF/.test(
        text,
      )
    )
      reject("restricted-content");
    if (/\/Length1\b/.test(dict)) {
      if (
        stream.length < 16 ||
        stream.readUInt32BE() !== 65536 ||
        Number(/\/Length1\s+(\d+)/.exec(dict)?.[1]) !== stream.length
      )
        reject("font-data");
      const n = stream.readUInt16BE(4);
      if (!n || n > 128 || stream.length < 12 + n * 16) reject("font-data");
      for (let i = 12; i < 12 + n * 16; i += 16)
        if (
          stream.readUInt32BE(i + 8) + stream.readUInt32BE(i + 12) >
          stream.length
        )
          reject("font-data");
      continue;
    }
    if (/\/Type\s*\/Metadata\b/.test(dict)) {
      if (
        !/\/Subtype\s*\/XML\b/.test(dict) ||
        !text.startsWith("<?xpacket") ||
        /<!|<script|&|rdf:resource/i.test(text)
      )
        reject("metadata");
      continue;
    }
    if (text.startsWith("/CIDInit")) {
      maps.set(id, cmap(text));
      continue;
    }
    if (/\/Subtype\s*\/Image\b/.test(dict)) {
      const w = Number(/\/Width\s+(\d+)/.exec(dict)?.[1]),
        h = Number(/\/Height\s+(\d+)/.exec(dict)?.[1]);
      if (
        !/\/BitsPerComponent\s+8\b/.test(dict) ||
        w > 2048 ||
        h > 2048 ||
        w *
          h *
          (/\/DeviceRGB\b/.test(dict)
            ? 3
            : /\/DeviceGray\b/.test(dict)
              ? 1
              : 0) !==
          stream.length
      )
        reject("image-data");
      continue;
    }
    if (/\/(?:Type|Subtype)\b/.test(dict) || /[^\t\r\n\x20-\xff]/.test(text))
      reject("stream-type");
    body.push(text);
  }
  // Certify a unique binding across all resource dictionaries. A name
  // with conflicting page-local definitions is outside this narrow profile.
  const fontIds = new Map<string, number>();
  const fontNames = new Map<string, ReturnType<typeof cmap> | null>();
  const objects = new Map(all.map((o) => [o.id, o]));
  const bindings = new Set<string>();
  for (const { dict } of all) {
    const rest = dict
      .replace(/\/Type\s*\/Font\b/g, " ")
      .replace(
        /\/Font\s*(?:\{([^{}]*)\}|(\d+)\s+0\s+R\b)/g,
        (_, direct: string | undefined, ref: string | undefined) => {
          const indirect = ref ? objects.get(Number(ref)) : undefined;
          const resource = direct ?? indirect?.dict.slice(1, -1);
          if (
            !resource ||
            indirect?.stream ||
            !/^\s*(?:\/[A-Za-z0-9+._-]+\s+\d+\s+0\s+R\s*)+$/.test(resource)
          )
            reject("font-resource");
          bindings.add(resource);
          return " ";
        },
      );
    // In particular reject a font array in ExtGState, which changes fonts without Tf.
    if (/\/Font\b/.test(rest)) reject("font-resource");
  }
  for (const resource of bindings) {
    const labels = new Set<string>();
    for (const [, name, ref] of resource.matchAll(
      /\/([a-zA-Z0-9+._-]+)\s+(\d+)\s+0\s+R\b/g,
    )) {
      const font = objects.get(Number(ref));
      if (
        !font ||
        font.stream ||
        !/\/Type\s*\/Font\b/.test(font.dict) ||
        labels.has(name)
      )
        reject("font-resource");
      labels.add(name);
      if (fontIds.has(name) && fontIds.get(name) !== font.id)
        reject("ambiguous-map");
      fontIds.set(name, font.id);
      const ids = [...font.dict.matchAll(/\/ToUnicode\s+(\d+)\s+0\s+R\b/g)];
      if (
        ids.length !== (font.dict.match(/\/ToUnicode\b/g)?.length ?? 0) ||
        ids.length > 1
      )
        reject("ambiguous-map");
      if (ids.length) {
        const table = maps.get(Number(ids[0][1]));
        if (!table) reject("missing-map");
        fontNames.set(name, table);
      } else {
        if (
          !/\/Subtype\s*\/Type1\b/.test(font.dict) ||
          !/\/BaseFont\s*\/(?:Helvetica(?:-Bold|-Oblique|-BoldOblique)?|Courier(?:-Bold)?|Times-Roman|Times-Bold)\b/.test(
            font.dict,
          ) ||
          /\/Encoding\b(?!\s*\/WinAnsiEncoding\b)/.test(font.dict)
        )
          reject("missing-map");
        fontNames.set(name, null);
      }
    }
  }
  for (const text of body) {
    let font: ReturnType<typeof cmap> | null | undefined;
    const saved: (typeof font)[] = [];
    const clear = text.replace(
      /\/([a-zA-Z0-9+._-]+)\s+-?(?:\d+(?:\.\d*)?|\.\d+)\s+Tf\b|\/Span\s*<<\s*\/ActualText\s*\(([a-z]{2})\)\s*>>\s*BDC\s+(?:(-?(?:\d{1,5}(?:\.\d{1,8})?|\.\d{1,8}))\s+(-?(?:\d{1,5}(?:\.\d{1,8})?|\.\d{1,8}))\s+Td\s+)?<([a-fA-F0-9]{4})>\s*Tj\s+EMC\b|(?<![A-Za-z0-9\/])[qQ]\b|<<(?:\s*\/MCID\s+\d+)\s*>>|<(?!<)[a-fA-F0-9\s]*>|\((?:[^()\\\x00-\x1f]|\\(?:[0-7]{1,3}|[\\()nrtfb]))*\)/g,
      (s, id, replacement, dx, dy, code) => {
        if (replacement) {
          // A single marked ligature. The ASCII replacement is a PDF text
          // string, not a series of glyph indices in the current font.
          const glyph =
            font?.width === 2 ? font.lookup.get(parseInt(code, 16)) : undefined;
          if (
            !glyph ||
            !/^[\uFB00-\uFB06]$/.test(glyph) ||
            glyph.normalize("NFKC") !== replacement ||
            (dx !== undefined &&
              (Math.abs(Number(dx)) > 4096 || Math.abs(Number(dy)) > 4096))
          )
            reject("ligature");
          inspect(replacement);
          record(glyph, replacement);
        } else if (id) {
          font = fontNames.get(id);
          if (font === undefined) reject("unknown-font");
        } else if (s === "q") {
          if (saved.length >= 128) reject("drawing-depth");
          saved.push(font);
        } else if (s === "Q") {
          if (!saved.length) reject("drawing-depth");
          font = saved.pop();
        } else if (!s.startsWith("<<")) {
          if (font === undefined) reject("unknown-font");
          const value = decodeString(s);
          if (font) {
            if (value.length % font.width) reject("glyph-width");
            for (let i = 0; i < value.length; i += font.width) {
              const glyph = font.lookup.get(
                font.width === 1
                  ? value.charCodeAt(i)
                  : value.charCodeAt(i) * 256 + value.charCodeAt(i + 1),
              );
              if (glyph === undefined) reject("glyph-missing");
              record(glyph);
            }
          } else record(value);
        }
        return " ";
      },
    );
    if (
      /[^a-zA-Z0-9\s'".*\[\]\/-]/.test(clear) ||
      /\/(?!F\d+\b|R\d+\b|G\d+\b|Im\d+\b|Icon\b|NonStruct\b|Lbl\b|P\b|Span\b|Artifact\b|H[1-6]\b|a\d+\b|f-\d+-\d+\b)/.test(
        clear,
      )
    )
      reject("drawing-language");
    if (saved.length) reject("drawing-depth");
    const ops = clear
      .replace(/\/[A-Za-z0-9-]+/g, " ")
      .replace(/[-.0-9\[\]]/g, " ")
      .trim()
      .split(/\s+/);
    if (
      ops.some(
        (op) =>
          op &&
          !/^(?:cm|re|gs|RG|rg|K|k|w|m|l|c|v|y|h|n|W\*?|S|s|f\*?|B\*?|b\*?|Do|BT|ET|BDC|BMC|EMC|Td|TD|Tm|TL|T\*|Tj|TJ|Tc|Ts|Tw|Tr|Tz|g|G|'|")$/.test(
            op,
          ),
      )
    )
      reject("drawing-operator");
    pages++;
  }
  if (!pages) reject("no-page-content");
  const original = visible.join("");
  inspect(original);
  inspect(accessible.join(""));
  inspect(original.normalize("NFKC"));
}
export function archiveProfile(data: Buffer): string | null {
  try {
    if (data.length > 262144) reject("size");
    const text = data.toString("latin1");
    if (
      /\/(?:Prev|Encrypt|ObjStm|XRef|XRefStm|OpenAction|AA|JavaScript|Launch|EmbeddedFiles?|AcroForm|Filespec|XFA)\b/.test(
        text,
      )
    )
      reject("restricted-objects");
    contents(objects(text));
    return null;
  } catch (e) {
    return e instanceof Error && /^pdf-[a-z-]+$/.test(e.message)
      ? e.message
      : "pdf-unverified";
  }
}
