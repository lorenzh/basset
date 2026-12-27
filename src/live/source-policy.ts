import { crc32, inflateSync } from "node:zlib";
import { posix } from "node:path";
import { isSafe } from "../core/paths.ts";

/** Additional local material from an explicitly authorized empty exercise.
 * No private bytes or file names belong in a public finding. */
export interface LocalSources {
  exercise?: true;
  pending: Record<string, string>;
  images: Record<string, Uint8Array>;
  pdfs?: Record<string, Uint8Array>;
}
export type Omission = {
  path?: string;
  rule: string;
  bytes: number;
  detail?: string;
};
export type SourceCapture = {
  files: Record<string, string>;
  excluded: Record<string, number>;
  local?: LocalSources;
  modes?: {
    directories: Record<string, number>;
    files: Record<string, number>;
  };
  omitted?: Omission[];
};
const hard =
  /-----BEGIN [^\n]*PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk-|AKIA|ASIA|xox[baprs]-)[A-Za-z0-9_-]{12,}|:\/\/[^/\s:]+:[^/\s@]+@|\b(?:Bearer\s+[a-z0-9._~+/-]{12,}|eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]+\.)|(?:authorization|access[_-]?token|api[_-]?key|client[_-]?secret|secret[_-]?key|refresh[_-]?token)["']?\s*[:=]\s*["'\x60][^"'\x60\r\n]{5,}["'\x60]/i;
const literal =
  /password["']?\s*([:=])\s*["'\x60]([^"'\x60\r\n]{5,})["'\x60]/gi;
export function isHardSecret(text: string) {
  return hard.test(text);
}
const program =
  /\.(?:html?|js|jsx|mjs|cjs|ts|tsx|mts|cts|vue|svelte|astro|py|rb|php|java|go|rs|kt|cs|dart|swift)$/i;
// No values, excerpts, paths or per-secret digests in public findings.
export function sensitiveRule(text: string) {
  if (/-----BEGIN [^\n]*PRIVATE KEY-----/.test(text)) return "private-key";
  if (/:\/\/[^/\s:]+:[^/\s@]+@/.test(text)) return "url-credentials";
  if (
    /\b(?:ghp_|github_pat_|sk-|AKIA|ASIA|xox[baprs]-)[A-Za-z0-9_-]{12,}|\b(?:Bearer\s+[a-z0-9._~+/-]{12,}|eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]+\.)/i.test(
      text,
    )
  )
    return "token-pattern";
  if (/authorization["']?\s*[:=]\s*["'\x60]/i.test(text))
    return "authorization-expression";
  if (/password["']?\s*[:=]/i.test(text)) return "password-expression";
  if (/(?:token|secret|key)["']?\s*[:=]/i.test(text))
    return "key-or-token-expression";
  return "restricted-content";
}

// Exercise-only local retention. Validate a fixed protocol prefix plus ONE
// reference. Never evaluate code or remove bytes from the stored source.
const dynamicHeader =
  /(?:^|[{\s,])["']?authorization["']?[ \t]*[:=][ \t]*(?:(?:"(?:Bearer|Basic) "|'(?:Bearer|Basic) ')[ \t]*\+[ \t]*[a-z_$][\w$]*(?:\.[a-z_$][\w$]*){0,7}|\x60(?:Bearer|Basic) \$\{[a-z_$][\w$]*(?:\.[a-z_$][\w$]*){0,7}\}\x60)(?=\s*[,};])/gim;
function localReference(path: string, text: string) {
  if (!/\.(?:c?js|mjs|jsx|tsx?|[mc]ts)$/i.test(path)) return false;
  if (sensitiveRule(text) !== "authorization-expression") return false;
  const rest = text.replace(dynamicHeader, " <local-reference> ");
  return (
    rest !== text &&
    !hard.test(rest) &&
    !/(?:password|token|key|secret|authorization)["']?\s*[:=]\s*["'\x60][^"'\x60\r\n]{1,}["'\x60]/i.test(
      rest,
    )
  );
}
const packageFile = /(?:^|\/)package\.json$/;

/** Only reviewable UI text and local synthetic test programs can enter the
 * secondary store. A flag never overrides a key, token or account export. */
export function candidate(
  path: string,
  text: string,
  exercise = false,
): "label" | "test" | "reference" | undefined {
  if (
    (!program.test(path) && !packageFile.test(path)) ||
    !isSafe(path) ||
    /(?:^|\/)(?:secrets?|credentials?|id_rsa|tokens?|oauth|accounts?|keys?)\./i.test(
      path,
    )
  )
    return;
  if (hard.test(text))
    return exercise && localReference(path, text) ? "reference" : undefined;
  const matches = [...text.matchAll(literal)];
  if (!matches.length) return;
  const labels = matches.every(
    (m) =>
      m[1] === ":" &&
      m[2].length <= 240 &&
      /\b(?:password|passwort|kennwort|passkey|passwörter)\b/i.test(m[2]) &&
      !/[\d@]|:\/\/|\$\{/.test(m[2]),
  );
  if (
    program.test(path) &&
    /(?:^|[._/-])(?:test|tests|spec)(?:[._/-]|$)/i.test(path) &&
    /node:test|\b(?:test|describe|it)\s*\(/.test(text)
  )
    return "test";
  if (labels) return "label";
}

/** Allow a narrow PNG subset. Check every chunk and pixel-row boundary.
 * No metadata, animation, interlace, compressed tail or network access. */
export function plainPng(data: Uint8Array) {
  const b = Buffer.from(data);
  if (
    b.length > 262144 ||
    !b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
  )
    return false;
  let p = 8,
    width = 0,
    height = 0,
    channels = 0;
  const chunks: Buffer[] = [];
  while (p + 12 <= b.length) {
    const n = b.readUInt32BE(p),
      end = p + 8 + n;
    if (
      end + 4 > b.length ||
      crc32(b.subarray(p + 4, end)) !== b.readUInt32BE(end)
    )
      return false;
    const type = b.toString("latin1", p + 4, p + 8);
    const bytes = b.subarray(p + 8, end);
    if (type === "IHDR" && p === 8 && n === 13) {
      width = bytes.readUInt32BE(0);
      height = bytes.readUInt32BE(4);
      channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[
        bytes[9]
      ];
      if (
        !width ||
        !height ||
        width > 1024 ||
        height > 1024 ||
        !channels ||
        bytes[8] !== 8 ||
        bytes[10] ||
        bytes[11] ||
        bytes[12]
      )
        return false;
    } else if (type === "IDAT" && channels) chunks.push(bytes);
    else if (type === "IEND" && !n && end + 4 === b.length && chunks.length) {
      const row = 1 + channels * width;
      try {
        const compressed = Buffer.concat(chunks);
        const result = inflateSync(compressed, {
          info: true,
          maxOutputLength: row * height,
        }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        if (
          result.buffer.length !== row * height ||
          result.engine.bytesWritten !== compressed.length
        )
          return false;
        for (let i = 0; i < height; i++)
          if (result.buffer[i * row] > 4) return false;
        return true;
      } catch {
        return false;
      }
    } else return false;
    p = end + 4;
  }
  return false;
}

export type AssetCheck = {
  missing: number;
  withheld: number;
  unresolved: number;
};
export function inspectResources(project: SourceCapture): AssetCheck {
  const result = { missing: 0, withheld: 0, unresolved: 0 };
  const known = { ...project.files, ...project.local?.pending };
  const names = new Set([
    ...Object.keys(known),
    ...Object.keys(project.local?.images ?? {}),
    ...Object.keys(project.local?.pdfs ?? {}),
  ]);
  const withheld = new Set(project.omitted?.map((m) => m.path));
  // An omitted source is a real coverage gap even without an HTML reference.
  const relevant = new Set(
    project.omitted
      ?.filter(
        (m) =>
          m.path &&
          (program.test(m.path) ||
            packageFile.test(m.path) ||
            /\.(?:css|sql|webmanifest)$/i.test(m.path)),
      )
      .map((m) => m.path),
  );
  const checked = new Set<string>();
  function reference(parent: string, raw: string, module = false) {
    if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) return;
    let path;
    try {
      path = decodeURIComponent(raw.split(/[?#]/)[0]);
    } catch {
      result.unresolved++;
      return;
    }
    if (!path || /[{}<>\\\x00]|^\/\//.test(path)) {
      result.unresolved++;
      return;
    }
    const relative = posix.normalize(posix.join(posix.dirname(parent), path));
    const roots = path.startsWith("/") ? [relative, path.slice(1)] : [relative];
    // TS resolves relative imports written with their emitted extension.
    // A JS caller still needs the actual runtime file, and declarations alone
    // are never an implementation.
    if (module && /\.(?:[mc]?ts|tsx)$/.test(parent) && /^\.{1,2}\//.test(path)) {
      for (const root of roots.slice()) {
        const stem = root.slice(0, -posix.extname(root).length);
        if (root.endsWith(".jsx") || root.endsWith(".js")) roots.push(stem + ".tsx");
        if (stem.endsWith(".d")) continue;
        if (root.endsWith(".js")) roots.push(stem + ".ts");
        else if (root.endsWith(".mjs")) roots.push(stem + ".mts");
        else if (root.endsWith(".cjs")) roots.push(stem + ".cts");
      }
    }
    if (module && !posix.extname(path))
      for (const root of roots.slice())
        for (const suffix of [
          ".js",
          ".mjs",
          ".cjs",
          ".ts",
          ".tsx",
          ".jsx",
          ".json",
          "/index.js",
          "/index.ts",
        ])
          roots.push(root + suffix);
    if (roots.some((p) => names.has(p))) return;
    if (roots.some((p) => relevant.has(p))) return;
    const key = roots.join("|");
    if (checked.has(key)) return;
    checked.add(key);
    if (roots.some((p) => withheld.has(p))) result.withheld++;
    else if ((!module && !posix.extname(path)) || !roots.some(isSafe))
      result.unresolved++;
    else result.missing++;
  }
  for (const [path, text] of Object.entries(known)) {
    if (/\.html?$/i.test(path)) {
      const clean = text.replace(/<!--[\s\S]*?-->/g, "");
      for (const match of clean.matchAll(/<(script|link|img)\b[^>]*>/gi)) {
        const attr = (name: string) =>
          new RegExp(
            "\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))",
            "i",
          )
            .exec(match[0])
            ?.slice(1)
            .find((x) => x != null);
        const link = match[1].toLowerCase() === "link";
        if (
          link &&
          !/(?:^|\s)(?:stylesheet|icon|apple-touch-icon|manifest)(?:\s|$)/i.test(
            attr("rel") ?? "",
          )
        )
          continue;
        const url = attr(link ? "href" : "src");
        if (url !== undefined) reference(path, url);
      }
    }
    if (/\.(?:html?|js|jsx|mjs|cjs|ts|tsx|mts|cts)$/i.test(path)) {
      const code = path.endsWith("html")
        ? Array.from(
            text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),
            (m) => m[1],
          ).join("\n")
        : text;
      // Static relative imports only. Bare packages and computed paths need
      // their runtime resolver and cannot establish a local dependency.
      for (const m of code.matchAll(
        /(?:^|[\s;(=])(?:import\s*(?:[^'"()\x60;]*?\bfrom\s*|\(\s*)?|export\s+[^'"()\x60;]*?\bfrom\s*|require\s*\(\s*)["'](\.{1,2}\/[^'"\n]+)["']/gm,
      ))
        reference(path, m[1], true);
    }
    if (packageFile.test(path)) {
      try {
        const pkg = JSON.parse(text);
        if (typeof pkg.main === "string") reference(path, pkg.main, true);
        const start = pkg.scripts?.start;
        if (typeof start === "string") {
          const cmd =
            /(?:^|\s)node\s+(?:--[^\s]+\s+)*["']?([a-z0-9._/-]+\.(?:mjs|cjs|js|ts))\b/i.exec(
              start,
            );
          if (cmd) reference(path, cmd[1], true);
        }
      } catch {
        result.unresolved++;
      }
    }
    if (/\.webmanifest$/i.test(path)) {
      try {
        const items = JSON.parse(text)?.icons;
        if (Array.isArray(items))
          for (const icon of items)
            if (typeof icon?.src === "string") reference(path, icon.src);
      } catch {
        result.unresolved++;
      }
    }
  }
  result.withheld += relevant.size;
  return result;
}
