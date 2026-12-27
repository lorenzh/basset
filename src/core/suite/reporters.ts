import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, appendFileSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkDirectory, preflightOutputs } from "../../project-files.ts";
import type { Extension, Reporter, ReporterEvent, SuiteReport } from "./api.ts";
import {
  annotations,
  consoleReport,
  githubReport,
  htmlReport,
  junitReport,
} from "./render.ts";

const output = {
  json: "result.json",
  html: "report.html",
  junit: "junit.xml",
  ndjson: "events.ndjson",
  github: "summary.md",
};
export function events(report: SuiteReport): ReporterEvent[] {
  const { runId, plan } = report;
  return [
    { type: "runStarted", version: 1, runId, plan },
    ...report.tests.map((test) => ({
      type: "testCompleted" as const,
      version: 1 as const,
      runId,
      test,
    })),
    { type: "runCompleted", version: 1, runId, report },
  ];
}
function pathFor(name: Reporter) {
  return typeof name === "string"
    ? name === "console"
      ? null
      : output[name]
    : "reporter-" + name.package.replaceAll("/", "-") + ".txt";
}
export function destinations(
  reporters: Reporter[],
  out: string,
  extras: (string | undefined)[],
  trust: boolean,
) {
  if (reporters.some((r) => typeof r === "object") && !trust)
    throw Error("Installed npm reporters require --trust-reporters");
  const paths = reporters
    .map(pathFor)
    .filter((s): s is string => s !== null)
    .map((name) => join(out, name));
  preflightOutputs(out, [], [...paths, ...extras], out);
  return paths;
}
// Each trusted package gets a separate process, no inherited environment or IPC
// to the result owner, a bounded output, and a private copy of the event stream.
const receiver = String.raw`
const chunks=[];
for await(const chunk of process.stdin)chunks.push(chunk);
const {extension,events}=JSON.parse(Buffer.concat(chunks).toString("utf8"));
const resolved=import.meta.resolve(extension.package);
if(!resolved.startsWith("file:"))throw Error();
const handle=(await import(resolved)).default;
if(typeof handle!=="function")throw Error();
for(const event of events){
 const text=await handle(event,extension.options??{});
 if(text!==undefined&&typeof text!=="string")throw Error();
 if(text!==undefined)process.stdout.write(text);
}
`;
async function extensionText(
  root: string,
  extension: Extension,
  stream: ReporterEvent[],
) {
  const deps = checkDirectory(join(root, "node_modules"));
  const permission =
    Number(process.versions.node.split(".")[0]) < 23
      ? "--experimental-permission"
      : "--permission";
  const payload = JSON.stringify({ extension, events: stream });
  return new Promise<string>((accept, reject) => {
    const child = spawn(
      process.execPath,
      [
        permission,
        "--allow-fs-read=" + deps,
        "--input-type=module",
        "--eval",
        receiver,
      ],
      {
        cwd: root,
        env: {},
        timeout: 5000,
        killSignal: "SIGKILL",
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    let size = 0;
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) child.kill("SIGKILL");
      else chunks.push(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 || size > 4 * 1024 * 1024)
        reject(Error("Reporter failed"));
      else accept(Buffer.concat(chunks).toString("utf8"));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(payload);
  });
}
export async function publishReports(
  root: string,
  report: SuiteReport,
  reporters: Reporter[],
  out: string,
) {
  const stream = events(report);
  const errors: string[] = [];
  await Promise.all(
    reporters.map(async (name) => {
      try {
        if (name === "console") {
          process.stdout.write(consoleReport(report));
          return;
        }
        const path = join(out, pathFor(name)!);
        const body =
          typeof name === "object"
            ? await extensionText(root, name, stream)
            : name === "json"
              ? JSON.stringify(report, null, 2) + "\n"
              : name === "html"
                ? htmlReport(report)
                : name === "junit"
                  ? junitReport(report)
                  : name === "ndjson"
                    ? stream.map((e) => JSON.stringify(e)).join("\n") + "\n"
                    : githubReport(report);
        mkdirSync(checkDirectory(out), { recursive: true, mode: 0o700 });
        writeFileSync(path, body, { flag: "wx", mode: 0o600 });
        if (name === "github" && process.env.GITHUB_ACTIONS === "true") {
          const summary = process.env.GITHUB_STEP_SUMMARY;
          if (summary && lstatSync(resolve(summary)).isFile())
            appendFileSync(summary, body);
          for (const entry of annotations(report)) console.log(entry);
        }
      } catch {
        if (typeof name === "object")
          console.error("Optional npm reporter failed: " + name.package);
        else errors.push(name);
      }
    }),
  );
  if (errors.length)
    throw Error(
      "Could not write built-in reports: " + errors.sort().join(", "),
    );
}
