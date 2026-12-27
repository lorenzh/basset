import { execFileSync } from "node:child_process";
import { resolve, relative, sep } from "node:path";
import { checkDirectory } from "../../project-files.ts";
import type { Reporter, SuiteOptions } from "./api.ts";

// Accidental-use guard. Only the operator's runner group, protected environment,
// reviewed workflow and disposable provider account establish actual trust.
const grants = new WeakSet<object>();
export function authorizedWorkflow(grant?: object) {
  return !!grant && grants.has(grant);
}
export function matchesJob(env: NodeJS.ProcessEnv, commit: string) {
  const repo = env.GITHUB_REPOSITORY;
  return (
    !!repo &&
    /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo) &&
    repo === env.BASSET_APPROVED_REPOSITORY &&
    env.BASSET_RUNNER_POLICY === "disposable-login" &&
    env.CI === "true" &&
    env.GITHUB_ACTIONS === "true" &&
    env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    env.RUNNER_ENVIRONMENT === "self-hosted" &&
    env.GITHUB_REF_PROTECTED === "true" &&
    env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_WORKFLOW_REF ===
      repo + "/.github/workflows/trusted-suite.yml@refs/heads/main" &&
    /^[a-f0-9]{40}$/.test(commit) &&
    env.GITHUB_SHA === commit &&
    env.GITHUB_WORKFLOW_SHA === commit &&
    env.BASSET_REVIEWED_SHA === commit &&
    [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT].every(
      (v) => !!v && /^[1-9][0-9]*$/.test(v),
    ) &&
    ![
      "GITHUB_TOKEN",
      "GH_TOKEN",
      "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
      "AWS_ACCESS_KEY_ID",
      "AWS_SECRET_ACCESS_KEY",
      "AWS_SESSION_TOKEN",
      "GOOGLE_APPLICATION_CREDENTIALS",
      "AZURE_CLIENT_SECRET",
    ].some((key) => env[key])
  );
}
function within(root: string, path: string) {
  const rel = relative(root, path);
  return (
    rel === "." ||
    rel === "" ||
    (!rel.split(sep).includes("..") && resolve(root, rel) === path)
  );
}
export function workflowGrant(
  options: SuiteOptions,
  commit: string,
  reporters: Reporter[],
) {
  const env = process.env;
  if (
    !matchesJob(env, commit) ||
    !env.GITHUB_WORKSPACE ||
    !env.RUNNER_TEMP ||
    !options.live ||
    !options.trusted ||
    !options.useLogin ||
    options.profiles?.length !== 1 ||
    options.trustReporters ||
    reporters.some((r) => typeof r !== "string") ||
    options.snapshot ||
    options.saveSnapshot ||
    options.onObservation ||
    !options.out
  )
    throw Error("Manual workflow authorization failed");
  const project = checkDirectory(options.root);
  const workspace = checkDirectory(env.GITHUB_WORKSPACE);
  const temp = checkDirectory(env.RUNNER_TEMP);
  if (
    !within(workspace, project) ||
    within(workspace, temp) ||
    !within(temp, checkDirectory(options.out))
  )
    throw Error("Untrusted workflow path");
  const git = (...args: string[]) =>
    execFileSync("git", ["--no-pager", "-c", "core.fsmonitor=false", ...args], {
      cwd: project,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
      env: {
        PATH: env.PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
      },
    });
  if (
    git("rev-parse", "--show-toplevel").trim() !== workspace ||
    git("rev-parse", "--verify", "HEAD").trim() !== commit ||
    git(
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignored=matching",
    ).length
  )
    throw Error("A clean, reviewed GitHub checkout is required");
  const grant = Object.freeze({});
  grants.add(grant);
  return grant;
}
