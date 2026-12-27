import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { limits } from "../live/isolation.ts";
import { digest } from "../live/files.ts";
import {
  parseProject,
  pathName,
  requireCheck,
  skillName,
} from "../checks/parse.ts";
import { readDocument } from "../checks/document.ts";
import type { Material, Project, Assertion } from "../checks/types.ts";

const decoder = new TextDecoder("utf8", { fatal: true, ignoreBOM: true });
const reserved =
  /^(?:AGENTS|GEMINI|CLAUDE)\.md$|^(?:credentials|oauth|secrets)\.json$|\.(?:key|pem|pfx)$/i;
function directory(root: string, path: string) {
  let dir = realpathSync(root);
  for (const name of pathName(path).split("/")) {
    dir = join(dir, name);
    requireCheck(lstatSync(dir).isDirectory(), "unsafe-material-directory");
  }
  return dir;
}

function readTree(root: string, path: string) {
  const files: { path: string; data: Buffer }[] = [];
  let size = 0;
  let entries = 0;
  function walk(dir: string, parent: string) {
    for (const entry of readdirSync(dir).sort()) {
      requireCheck(++entries <= 512, "material-entry-limit");
      const relative = pathName(parent + entry);
      const full = join(dir, entry);
      const stat = lstatSync(full);
      if (stat.isDirectory()) walk(full, relative + "/");
      else {
        requireCheck(
          stat.isFile() &&
            stat.nlink === 1 &&
            stat.size <= 524288 &&
            (size += stat.size) <= 4194304,
          "unsafe-material-file",
        );
        files.push({ path: relative, data: readFileSync(full) });
      }
    }
  }
  walk(directory(root, path), "");
  return files;
}

// Read only committed blobs in a local repository. No hooks, external worktree,
// credential helper, lazy fetch, smudge filter, checkout or host Git config.
function committed(
  root: string,
  path: string,
  commit: string,
  files?: string[],
) {
  const gitdir = join(directory(root, path), ".git");
  requireCheck(lstatSync(gitdir).isDirectory(), "missing-repository");
  function git(args: string[], input?: string) {
    const res = spawnSync(
      "/usr/bin/prlimit",
      [
        ...limits(12, null, false),
        "--ro-bind",
        gitdir,
        "/repo",
        "--chdir",
        "/repo",
        "--",
        "/usr/bin/git",
        "--no-replace-objects",
        "--git-dir=/repo",
        ...args,
      ],
      {
        env: {
          PATH: "/usr/bin",
          HOME: "/home/agent",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
          GIT_NO_LAZY_FETCH: "1",
        },
        input,
        maxBuffer: 5000000,
        timeout: 12000,
        killSignal: "SIGKILL",
      },
    );
    requireCheck(!res.error && res.status === 0, "git-project-unavailable");
    return res.stdout;
  }
  requireCheck(
    git(["cat-file", "-t", commit]).toString().trim() === "commit",
    "commit-required",
  );
  const names = decoder
    .decode(
      git([
        "--literal-pathspecs",
        "ls-tree",
        "-r",
        "-z",
        commit,
        "--",
        ...(files ?? []),
      ]),
    )
    .split("\0")
    .slice(0, -1);
  requireCheck(names.length > 0 && names.length <= 512, "invalid-repo-size");
  const tree = names.map((entry) => {
    const row = /^100(?:644|755) blob ([a-f0-9]{40,64})\t(.+)$/.exec(entry);
    requireCheck(row, "invalid-git-kind");
    return { oid: row[1], path: pathName(row[2]) };
  });
  if (files) {
    const expected = new Set(files);
    requireCheck(
      tree.length === expected.size &&
        tree.every((row) => expected.has(row.path)),
      "repo-file-missing",
    );
  }
  const result = git(
    ["cat-file", "--batch"],
    tree.map((x) => x.oid + "\n").join(""),
  );
  let cursor = 0;
  return tree.map(({ oid, path }) => {
    const nl = result.indexOf(10, cursor);
    const [sha, type, length] = result
      .subarray(cursor, nl)
      .toString()
      .split(" ");
    requireCheck(
      nl > cursor &&
        sha === oid &&
        type === "blob" &&
        /^\d+$/.test(length) &&
        Number(length) <= 524288,
      "invalid-repo-blob",
    );
    const data = result.subarray(nl + 1, nl + 1 + Number(length));
    cursor = nl + 2 + Number(length);
    requireCheck(
      data.length === Number(length) && result[cursor - 1] === 10,
      "incomplete-repo-blob",
    );
    return { path, data };
  });
}

export function prepareStructure(root: string, skill: string): Material {
  pathName(skill);
  let entries: ReturnType<typeof readTree> = [];
  try {
    entries = readTree(root, skill);
  } catch {
    /* checkStructure reports invalid paths. */
  }
  return {
    skills: [skill],
    inputs: entries.map((x) => ({
      path: skill + "/" + x.path,
      sha256: digest(x.data),
    })),
    workspace: { files: [], setup: [], checks: [] },
    files: [],
    dependencies: [skill, ...entries.map((x) => skill + "/" + x.path)],
  };
}

export function prepareMaterial(
  root: string,
  skills: string[],
  project: Project = { type: "empty" },
  assertions: Assertion[] = [],
): Material {
  parseProject(project);
  const input: Material = {
    skills: [...skills],
    inputs: [],
    dependencies: [],
    files: [
      ...new Set(assertions.flatMap((x) => ("path" in x ? [x.path] : []))),
    ],
    workspace: {
      files: [],
      setup: project.setup ?? [],
      checks: assertions.filter((x) => x.type === "command"),
    },
  };
  requireCheck(
    new Set(skills.map((s) => skillName(basename(s)))).size === skills.length,
    "duplicate-skill-name",
  );
  let remaining = 4194304;
  function accept(path: string, data: Buffer) {
    requireCheck(
      !path.split("/").some((part) => reserved.test(part)) &&
        (remaining -= data.length) >= 0,
      "unsafe-material",
    );
    const text = decoder.decode(data);
    requireCheck(!text.includes("\0"), "binary-material");
    return text;
  }
  try {
    for (const path of skills) {
      const tree = readTree(root, path);
      const entry = tree.find((x) => x.path === "SKILL.md");
      requireCheck(entry, "skill-document-missing");
      const doc = readDocument(decoder.decode(entry.data), basename(path));
      requireCheck(!doc.reason, "invalid-skill-document");
      input.dependencies.push(path);
      for (const row of tree) {
        requireCheck(
          row.path === "SKILL.md" || !/(^|\/)SKILL\.md$/i.test(row.path),
          "nested-skill",
        );
        accept(row.path, row.data);
        const file = path + "/" + row.path;
        input.inputs.push({ path: file, sha256: digest(row.data) });
        input.dependencies.push(file);
      }
    }
    if (project.type !== "empty") {
      const tree =
        project.type === "repo"
          ? committed(root, project.path, project.commit, project.files)
          : readTree(root, project.path);
      input.dependencies.push(project.path);
      for (const row of tree) {
        requireCheck(
          !/(^|\/)SKILL\.md$/i.test(row.path),
          "project-contains-skill",
        );
        input.workspace.files.push({
          path: row.path,
          sha256: digest(row.data),
          text: accept(row.path, row.data),
        });
        if (project.type === "fixture")
          input.dependencies.push(project.path + "/" + row.path);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/^[a-z][a-z-]+$/.test(message)) throw Error(message);
    throw Error("unsafe-or-missing-material");
  }
  requireCheck(
    input.inputs.length + input.workspace.files.length <= 512,
    "too-many-material-files",
  );
  return input;
}
