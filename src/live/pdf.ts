import { inflateSync } from "node:zlib";
import { isHardSecret } from "./source-policy.ts";

/** An intentionally narrow local quarantine profile, not a document sanitizer.
 * No object streams, scripts, external references, attachments or incremental updates.
 * Never pass a PDF to an agent, render it, or execute a viewer during capture.
 */
const names = new Set(
  "Type Catalog Pages Lang ViewerPreferences DisplayDocTitle Count Kids Page Parent MediaBox Resources Contents Font Subtype Type1 BaseFont Encoding Helvetica Helvetica-Bold Helvetica-Oblique Helvetica-BoldOblique Courier Courier-Bold Times-Roman Times-Bold WinAnsiEncoding XObject Image Width Height ColorSpace DeviceRGB DeviceGray BitsPerComponent Filter FlateDecode Length Title Icon".split(
    " ",
  ),
);
const resource = /^(?:F|Im|I)[0-9]{1,3}$/;
const sensitive = (value: string) =>
  isHardSecret(value) ||
  /password\s*[:=]\s*\S{4,}|\/(?:home|Users)\/|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/i.test(
    value,
  );
function strings(source: string, content = false) {
  const literal = source.replace(
    /\(([^()\\\x00-\x1f]{0,2048})\)/g,
    (_, s: string) => {
      if (sensitive(s)) throw Error();
      return " ";
    },
  );
  if (!content) return literal;
  const text: string[] = [];
  const cleaned = literal.replace(/<([0-9a-fA-F]+)>/g, (_, s: string) => {
    if (s.length % 2) throw Error();
    const decoded = Buffer.from(s, "hex").toString("latin1");
    if (/[\x00-\x08]/.test(decoded)) throw Error();
    text.push(decoded);
    return " ";
  });
  if (sensitive(text.join(""))) throw Error();
  return cleaned;
}
function content(data: Buffer) {
  const source = strings(data.toString("latin1"), true);
  return source
    .trim()
    .split(/\s+/)
    .every((t) =>
      /^(?:[-+]?(?:[0-9]{1,8}(?:\.[0-9]{0,9})?|\.[0-9]{1,9})|BT|ET|Tf|Td|TD|Tm|TL|T\*|Tj|Tc|Tw|Ts|q|Q|cm|rg|RG|g|G|w|m|l|re|S|f|Do|\/(?:(?:F|Im|I)[0-9]{1,3}|Icon))$/.test(
        t,
      ),
    );
}

function dictionary(raw: string, objects: number) {
  if (!raw.startsWith("<<") || !raw.endsWith(">>") || raw.length > 16384)
    throw Error();
  const cleaned = strings(raw).replace(
    /([0-9]+)\s+0\s+R\b/g,
    (_, n: string) => {
      if (Number(n) < 1 || Number(n) > objects) throw Error();
      return " ";
    },
  );
  const stack: string[] = [];
  const tokens =
    /\s+|<<|>>|\[|\]|\/[a-zA-Z0-9-]+|true|false|-?[0-9]{1,10}(?:\.[0-9]{1,9})?/y;
  let at = 0;
  while (at < cleaned.length) {
    tokens.lastIndex = at;
    const value = tokens.exec(cleaned)?.[0];
    if (!value) throw Error();
    at = tokens.lastIndex;
    if (value === "<<" || value === "[") stack.push(value);
    if (
      (value === ">>" && stack.pop() !== "<<") ||
      (value === "]" && stack.pop() !== "[")
    )
      throw Error();
    if (
      value.startsWith("/") &&
      !names.has(value.slice(1)) &&
      !resource.test(value.slice(1))
    )
      throw Error();
    if (stack.length > 12 || (!stack.length && at < cleaned.length))
      throw Error();
  }
  if (stack.length) throw Error();
  return cleaned;
}
function field(dict: string, key: string) {
  const m = [
    ...dict.matchAll(new RegExp("/" + key + "\\s+([0-9]+)(?=\\s|>)", "g")),
  ];
  if (m.length !== 1) throw Error();
  return Number(m[0][1]);
}
/** Diagnostics classify an exclusion, never override it or expose a matched value. */
export function rejectedPdf(bytes: Buffer) {
  if (bytes.length > 262144) return "pdf-size";
  const pdf = bytes.toString("latin1");
  if (!/^%PDF-1\.[3-7]\r?\n/.test(pdf)) return "pdf-header";
  if (
    /\/(?:OpenAction|JavaScript|JS|Launch|EmbeddedFiles?|Encrypt|XFA|AA)\b|\/\w*#[a-f0-9]{2}/i.test(
      pdf,
    )
  )
    return "pdf-restricted-objects";
  if (!/\nxref\r?\n/.test(pdf) || /\/(?:Prev|XRefStm|ObjStm)\b/.test(pdf))
    return "pdf-cross-reference";
  if (/\/Filter\s*(?!\s|\/FlateDecode\b)/.test(pdf))
    return "pdf-unsupported-filter";
  return "pdf-outside-profile";
}
export function localPdf(bytes: Buffer): boolean {
  try {
    if (bytes.length > 262144) return false;
    const text = bytes.toString("latin1");
    const header = /^%PDF-1\.[3-7]\r?\n(?:%[\x80-\xff]{4,8}\r?\n)?/.exec(text);
    const end = /\nstartxref\r?\n([0-9]{1,6})\r?\n%%EOF\r?\n?$/.exec(text);
    if (!header || !end) return false;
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
      return false;
    const trailer =
      /^<<\s*\/Size\s+(\d+)\s*\/Root\s+(\d+)\s+0\s+R(?:\s*\/Info\s+(\d+)\s+0\s+R)?\s*>>$/.exec(
        lines.slice(count + 4).join("\n"),
      );
    if (
      !trailer ||
      Number(trailer[1]) !== count + 1 ||
      Number(trailer[3] ?? 1) > count
    )
      return false;
    const offsets = lines
      .slice(3, count + 3)
      .map((line) => Number(/^([0-9]{10}) 00000 n ?$/.exec(line)?.[1]));
    if (offsets[0] !== header[0].length) return false;
    offsets.push(xref);
    let remaining = 4 * 1024 * 1024,
      root = 0,
      pages = 0,
      contents = 0;
    for (let i = 0; i < count; i++) {
      const piece = text.slice(offsets[i], offsets[i + 1]);
      const opening = new RegExp("^" + (i + 1) + " 0 obj\\r?\\n").exec(piece);
      const closing = /\r?\nendobj\r?\n$/.exec(piece);
      if (!opening || !closing) return false;
      const body = piece.slice(opening[0].length, closing.index);
      const start = /\r?\nstream\r?\n/.exec(body);
      const dict = dictionary(start ? body.slice(0, start.index) : body, count);
      if (!start) {
        if (/\/(?:Length|Filter|Image)\b/.test(dict)) return false;
        if (/\/Type\s*\/Catalog\b/.test(dict)) {
          if (root) return false;
          root = i + 1;
        }
        if (/\/Type\s*\/Page\b/.test(dict)) pages++;
        continue;
      }
      const offset = start.index + start[0].length;
      const size = field(dict, "Length");
      if (!/^\r?\nendstream$/.test(body.slice(offset + size))) return false;
      const raw = Buffer.from(body.slice(offset, offset + size), "latin1");
      let data: Uint8Array = raw;
      if (/\/Filter\b/.test(dict)) {
        if (
          !/\/Filter\s*\/FlateDecode\b/.test(dict) ||
          dict.match(/\/Filter\b/g)?.length !== 1
        )
          return false;
        const decoded = inflateSync(raw, {
          maxOutputLength: remaining,
          info: true,
        }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        if (decoded.engine.bytesWritten !== raw.length) return false;
        data = decoded.buffer;
      }
      remaining -= data.length;
      if (remaining < 0 || !data.length) return false;
      if (/\/Subtype\s*\/Image\b/.test(dict)) {
        const w = field(dict, "Width"),
          h = field(dict, "Height");
        const channels = /\/ColorSpace\s*\/DeviceRGB\b/.test(dict)
          ? 3
          : /\/ColorSpace\s*\/DeviceGray\b/.test(dict)
            ? 1
            : 0;
        if (
          !/\/Type\s*\/XObject\b/.test(dict) ||
          field(dict, "BitsPerComponent") !== 8 ||
          w > 2048 ||
          h > 2048 ||
          w * h * channels !== data.length
        )
          return false;
      } else {
        if (/\/(?:Type|Subtype)\b/.test(dict) || !content(Buffer.from(data)))
          return false;
        contents++;
      }
    }
    return root === Number(trailer[2]) && root > 0 && pages > 0 && contents > 0;
  } catch {
    return false;
  }
}
