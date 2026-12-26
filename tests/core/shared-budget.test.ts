import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  accessSync,
  constants,
  chmodSync,
  symlinkSync,
  renameSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SessionBudget, type BudgetReservation } from "../../src/core/budget.ts";
import { SharedSessionBudget } from "../../src/core/shared-budget.ts";
import type { Budget } from "../../src/core/types.ts";

const CHILD = "shared-budget-child";
const UNAVAILABLE = "Shared budget unavailable";
const settings: Budget = { sessions: 5, tokens: 50, secondsPerSession: 8, unknown: "warn" };

/** The direct calls exist on both classes, but not on BudgetCoordinator. */
type AnyBudget = SessionBudget | SharedSessionBudget;

/** Real budget calls for separate processes. The outer part runs before the common start signal. */
const actions: Record<string, (directory: string, job: string) => () => unknown> = {
  claim: (directory, job) => () => {
    try {
      SharedSessionBudget.open(directory, job);
      return "claimed";
    } catch (error) {
      return (error as Error).message;
    }
  },
  drain: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    let round = 0;
    return () => {
      let granted = 0;
      // Two rounds of one booking guarantee measurable overlap independently
      // of the scheduler. Then all processes contend for the remaining places.
      if (round++ < 2) return Number(budget.reserve(1));
      while (budget.reserve(1)) granted += 1;
      return granted;
    };
  },
  "drain-pairs": (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    let round = 0;
    return () => {
      let granted = 0;
      if (round++ < 2) return Number(budget.allocate(2) !== undefined);
      while (budget.allocate(2)) granted += 1;
      return granted;
    };
  },
  group: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    return () => budget.reserveGroup(4);
  },
  spend: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    return () => {
      const held = budget.reserveGroup(25);
      for (let i = 0; i < 25; i += 1) budget.charge(3);
      return held;
    };
  },
  hold: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    return () => budget.reserve(1);
  },
  overrun: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    const amounts = [35, 6];
    let ticket: BudgetReservation | undefined;
    return () => {
      if (!ticket) {
        ticket = budget.allocate(2, 5);
        return ticket?.tokensPerSession;
      }
      ticket.charge(amounts.shift()!);
      return ticket.funded;
    };
  },
  partial: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    return () => {
      const ticket = budget.allocate(2, 10)!;
      ticket.charge(null, 4);
      ticket.charge(null, 17);
      try {
        ticket.charge(null, 17);
        return "settled twice";
      } catch (error) {
        return [ticket.tokensPerSession, (error as Error).message];
      }
    };
  },
  crash: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    return () => {
      const ticket = budget.allocate(2, 5)!;
      ticket.charge(3);
      return ticket.tokensPerSession;
    };
  },
  // Bounded, so that a lost parent cannot leave an endless writer behind.
  write: (directory, job) => {
    const budget = SharedSessionBudget.open(directory, job);
    return () => {
      for (let i = 0; i < 1000; i += 1) budget.charge(1);
      return "finished";
    };
  },
};

function reply(child: ChildProcess): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const settle = (finish: () => void) => {
      child.off("message", received);
      child.off("exit", exited);
      child.off("error", reject);
      finish();
    };
    const received = (value: unknown) => settle(() => resolve(value));
    const exited = () => settle(() => reject(new Error("Child exited before it replied")));
    child.on("message", received);
    child.on("exit", exited);
    child.on("error", reject);
  });
}

/** Runs the next step of one child. */
function step(child: ChildProcess): Promise<unknown> {
  const answer = reply(child);
  child.send("go");
  return answer;
}

/** Kills one of our own children and waits until it is gone. */
async function kill(child: ChildProcess): Promise<NodeJS.Signals | null> {
  if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
    const gone = once(child, "exit");
    child.kill("SIGKILL");
    await gone;
  }
  return child.signalCode;
}

/** A private parent directory. Cleanup stops leftover children before it removes any files. */
function workspace(t: TestContext) {
  const parent = mkdtempSync(join(tmpdir(), "basset-budget-"));
  const children: ChildProcess[] = [];
  t.after(async () => {
    await Promise.all(children.map(kill));
    rmSync(parent, { recursive: true, force: true });
  });
  const directory = join(parent, "budget");

  /** Resolves once every child is ready for the start signal. */
  async function launch(action: string, jobs: string[]): Promise<ChildProcess[]> {
    const started = jobs.map((job) =>
      fork(fileURLToPath(import.meta.url), [CHILD, action, directory, job], {
        env: {},
        execArgv: [],
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      }),
    );
    children.push(...started);
    assert.deepEqual(
      await Promise.all(started.map(reply)),
      jobs.map(() => "ready"),
    );
    return started;
  }

  async function together(action: string, jobs: string[]): Promise<unknown[]> {
    const started = await launch(action, jobs);
    const request = () => {
      const replies = started.map(reply);
      for (const child of started) child.send("go");
      return Promise.all(replies);
    };
    const paced = action.startsWith("drain");
    if (paced) {
      for (let round = 0; round < 2; round++)
        assert.deepEqual(
          await request(),
          jobs.map(() => 1),
        );
    }
    const replies = await request();
    const values = paced ? replies.map((n) => Number(n) + 2) : replies;
    for (const child of started) {
      const gone = once(child, "exit");
      child.disconnect();
      assert.deepEqual(await gone, [0, null]);
    }
    return values;
  }

  return { parent, directory, launch, together };
}

function recordFile(directory: string, sequence: number): string {
  return join(directory, String(sequence).padStart(8, "0") + ".json");
}

function recordNames(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => /^\d{8}\.json$/.test(name))
    .sort();
}

/** Parses every record, so a partial one fails here. */
function records(directory: string): Record<string, unknown>[] {
  return recordNames(directory).map((name, index) => {
    const row = JSON.parse(readFileSync(join(directory, name), "utf8"));
    assert.equal(name, String(index).padStart(8, "0") + ".json");
    assert.equal(row.sequence, index);
    return row;
  });
}

/** Fixed text only. Paths, content and the original error must not leak. */
function refuses(work: () => unknown, message: string) {
  assert.throws(work, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, message);
    assert.equal(error.cause, undefined);
    return true;
  });
}

function register() {
  const classes: Record<string, (t: TestContext) => (budget: Budget) => AnyBudget> = {
    SessionBudget: () => (budget) => new SessionBudget(budget),
    SharedSessionBudget: (t) => (budget) => {
      const { directory } = workspace(t);
      SharedSessionBudget.create(directory, budget, ["only"]);
      return SharedSessionBudget.open(directory, "only");
    },
  };
  for (const [name, prepare] of Object.entries(classes)) {
    test(name + " follows the shared budget rules", (t) => {
      const make = prepare(t);

      assert.throws(() => make({ ...settings, unknown: "ignore" } as unknown as Budget), /Invalid budget/);
      const places = make(settings);
      assert.equal(places.maxSecondsPerSession, 8);
      assert.deepEqual(places.available, { sessions: 5, tokens: 50 });
      for (const width of [0, -1, 1.5, NaN, Infinity, 6]) {
        assert.equal(places.canReserve(width), false);
        assert.equal(places.reserveGroup(width), false);
      }
      assert.equal(places.reserve(3 as number as 1), false);
      assert.equal(places.canReserve(5), true);
      assert.equal(places.available.sessions, 5);
      assert.equal(places.reserveGroup(4), true);
      assert.equal(places.reserve(2), false);
      assert.equal(places.available.sessions, 1);
      assert.equal(places.reserve(1), true);
      assert.equal(places.reserve(1), false);

      const tokens = make(settings);
      for (const amount of [-1, 1.5, NaN, Infinity])
        refuses(() => tokens.charge(amount), "Invalid token usage");
      tokens.charge(null);
      tokens.charge(49);
      assert.deepEqual(tokens.available, { sessions: 5, tokens: 1 });
      assert.equal(tokens.reserve(1), true);
      tokens.charge(10);
      assert.deepEqual(tokens.available, { sessions: 4, tokens: 0 });
      assert.equal(tokens.funded, false);
      assert.equal(tokens.canReserve(1), false);
      assert.equal(tokens.reserve(1), false);

      const stopped = make({ ...settings, unknown: "stop" });
      assert.equal(stopped.funded, false);
      assert.equal(stopped.canReserve(1), false);
      assert.equal(stopped.reserve(1), false);
      assert.equal(stopped.allocate(1), undefined);
      assert.equal(stopped.available.sessions, 5);
    });

    test(name + " settles tickets and direct reservations separately", (t) => {
      const budget = prepare(t)(settings);
      const totals = () => [budget.reservedTokens, budget.available.tokens];
      for (const width of [0, -1, 1.5, NaN, 6]) assert.equal(budget.allocate(width), undefined);
      for (const limit of [0, -1, 1.5, NaN]) assert.equal(budget.allocate(1, limit), undefined);
      assert.deepEqual(budget.available, { sessions: 5, tokens: 50 });

      const first = budget.allocate(1, 4)!;
      const second = budget.allocate(1, 6)!;
      assert.deepEqual([first.tokensPerSession, second.tokensPerSession], [4, 6]);
      // 40 free tokens for 3 places bind 13 for the direct reservation.
      assert.equal(budget.reserve(1), true);
      assert.deepEqual(totals(), [23, 27]);

      // Only the direct place is settled. The next direct report has no place and counts as usage.
      budget.charge(20);
      assert.deepEqual(totals(), [10, 20]);
      budget.charge(1);
      assert.deepEqual(totals(), [10, 19]);
      assert.deepEqual([first.funded, second.funded], [true, true]);

      for (const amounts of [[-1], [1.5], [NaN], [5, 5], [null, -1]] as [number | null, number?][])
        refuses(() => second.charge(...amounts), "Invalid token usage");
      assert.deepEqual(totals(), [10, 19]);

      // Tickets finish in any order, and each place takes one report.
      second.charge(0);
      assert.deepEqual(totals(), [4, 25]);
      assert.deepEqual([first.funded, second.funded], [true, false]);
      refuses(() => second.charge(0), "Reservation already settled");
      // The share of 4 stays bound in total, 3 of it as known usage.
      first.charge(null, 3);
      assert.deepEqual(totals(), [1, 25]);

      // Shares 12 and 13. The older one must be settled first.
      assert.equal(budget.reserve(1), true);
      assert.equal(budget.reserve(1), true);
      assert.deepEqual(totals(), [26, 0]);
      budget.charge(0);
      assert.deepEqual(totals(), [14, 12]);
      // A lower bound above the share replaces it.
      budget.charge(null, 15);
      assert.deepEqual(totals(), [1, 10]);
      assert.equal(budget.available.sessions, 0);
    });
  }

  test("create validates first and never takes over an existing directory", (t) => {
    const { parent, directory } = workspace(t);
    const budgets = [
      { ...settings, sessions: 0 },
      { ...settings, tokens: 1.5 },
      { ...settings, secondsPerSession: NaN },
      { ...settings, unknown: "ignore" },
      null,
    ];
    for (const budget of budgets)
      refuses(() => SharedSessionBudget.create(directory, budget as Budget, ["a"]), "Invalid budget");
    for (const jobs of [[], [""], ["a", "a"], "a", [1]])
      refuses(() => SharedSessionBudget.create(directory, settings, jobs as string[]), "Invalid budget jobs");
    assert.equal(existsSync(directory), false);

    const failed = "Shared budget could not be created";
    refuses(() => SharedSessionBudget.create(join(parent, "absent", "budget"), settings, ["a"]), failed);
    SharedSessionBudget.create(directory, settings, ["a"]);
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.deepEqual(readdirSync(directory), ["00000000.json"]);
    const before = readFileSync(recordFile(directory, 0), "utf8");
    refuses(() => SharedSessionBudget.create(directory, settings, ["a"]), failed);
    assert.equal(readFileSync(recordFile(directory, 0), "utf8"), before);

    const foreign = join(parent, "foreign");
    mkdirSync(foreign);
    writeFileSync(join(foreign, "note.txt"), "keep");
    refuses(() => SharedSessionBudget.create(foreign, settings, ["a"]), failed);
    assert.deepEqual(readdirSync(foreign), ["note.txt"]);
    refuses(() => SharedSessionBudget.open(foreign, "a"), UNAVAILABLE);
    refuses(() => SharedSessionBudget.open(join(parent, "absent"), "a"), UNAVAILABLE);
  });

  test("a listed job opens once and leaves similar names alone", (t) => {
    const { directory } = workspace(t);
    const jobs = ["node-22", "node-22-a2", "node/22", "__proto__"];
    SharedSessionBudget.create(directory, settings, jobs);
    refuses(() => SharedSessionBudget.open(directory, "node-2"), "Unknown budget job");
    refuses(() => SharedSessionBudget.open(directory, "constructor"), "Unknown budget job");
    assert.equal(records(directory).length, 1);
    for (const job of jobs) {
      SharedSessionBudget.open(directory, job);
      refuses(() => SharedSessionBudget.open(directory, job), "Budget job already claimed");
    }
    assert.deepEqual(
      records(directory)
        .slice(1)
        .map((row) => row.job),
      jobs,
    );
  });

  test("the residual keeps missing, unknown and excess usage apart", (t) => {
    const { directory } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["a", "b", "idle"]);
    const a = SharedSessionBudget.open(directory, "a");
    const b = SharedSessionBudget.open(directory, "b");
    assert.deepEqual(a.residual, { unreported: 0, unknown: 0, overrun: 0 });
    assert.equal(a.reserveGroup(2), true);
    assert.equal(b.reserveGroup(2), true);
    a.charge(null);
    assert.deepEqual(b.residual, { unreported: 3, unknown: 1, overrun: 0 });
    a.charge(20);
    // One report too many from job a must not settle a session of job b.
    a.charge(5);
    assert.deepEqual(b.residual, { unreported: 2, unknown: 1, overrun: 0 });
    b.charge(32);
    assert.deepEqual(a.residual, { unreported: 1, unknown: 1, overrun: 7 });
    assert.deepEqual(a.available, { sessions: 1, tokens: 0 });
    assert.equal(a.reserve(1), false);
  });

  test("a write failure closes only the affected instance", (t) => {
    const { directory } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["writer", "other"]);
    const writer = SharedSessionBudget.open(directory, "writer");
    const ticket = writer.allocate(1, 5)!;
    chmodSync(directory, 0o500);
    try {
      try {
        accessSync(directory, constants.W_OK);
        return t.skip("This process can override directory permissions");
      } catch (error) {
        assert.equal((error as NodeJS.ErrnoException).code, "EACCES");
      }
      assert.equal(writer.available.sessions, 4);
      refuses(() => ticket.charge(2), UNAVAILABLE);
    } finally {
      chmodSync(directory, 0o700);
    }
    refuses(() => writer.reserve(1), UNAVAILABLE);
    refuses(() => ticket.charge(2), UNAVAILABLE);
    // The lost report changes nothing for others. The place and its tokens stay bound.
    const other = SharedSessionBudget.open(directory, "other");
    assert.deepEqual(other.available, { sessions: 4, tokens: 45 });
    assert.equal(other.residual.unreported, 1);
    assert.ok(other.reserveGroup(4));
  });

  const limited = { timeout: 60_000 };

  test("one of six processes claims a job", limited, async (t) => {
    const { directory, together } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["same"]);
    const values = await together("claim", Array(6).fill("same"));
    assert.deepEqual(values.sort(), [...Array(5).fill("Budget job already claimed"), "claimed"]);
    assert.equal(records(directory).length, 2);
  });

  test("eight processes share exactly 50 sessions", limited, async (t) => {
    const { directory, together } = workspace(t);
    const jobs = Array.from({ length: 8 }, (_, i) => "job-" + i);
    SharedSessionBudget.create(directory, { ...settings, sessions: 50 }, [...jobs, "observer"]);
    const granted = await together("drain", jobs);
    const owners = records(directory)
      .filter((row) => row.type === "reserve")
      .map((row) => row.job);
    assert.equal(owners.length, 50);
    assert.deepEqual(
      granted,
      jobs.map((job) => owners.filter((owner) => owner === job).length),
    );
    // Jobs running one after another would change the owner seven times at most.
    const switches = owners.filter((owner, i) => i > 0 && owner !== owners[i - 1]).length;
    assert.ok(switches >= jobs.length, "The processes did not overlap");
    const observer = SharedSessionBudget.open(directory, "observer");
    assert.equal(observer.available.sessions, 0);
    assert.equal(observer.residual.unreported, 50);
  });

  test("competing groups are held completely or not at all", limited, async (t) => {
    const { directory, together } = workspace(t);
    const jobs = ["a", "b", "c", "d"];
    SharedSessionBudget.create(directory, { ...settings, sessions: 10 }, [...jobs, "observer"]);
    const values = await together("group", jobs);
    assert.deepEqual(values.sort(), [false, false, true, true]);
    assert.equal(SharedSessionBudget.open(directory, "observer").available.sessions, 2);
  });

  test("concurrent reports lose no tokens", limited, async (t) => {
    const { directory, together } = workspace(t);
    const jobs = ["a", "b", "c", "d"];
    const budget = { ...settings, sessions: 100, tokens: 1000 };
    SharedSessionBudget.create(directory, budget, [...jobs, "observer"]);
    assert.deepEqual(await together("spend", jobs), [true, true, true, true]);
    const observer = SharedSessionBudget.open(directory, "observer");
    assert.deepEqual(observer.available, { sessions: 0, tokens: 700 });
    assert.deepEqual(observer.residual, { unreported: 0, unknown: 0, overrun: 0 });
  });

  test("a killed process keeps its session, and other jobs continue", limited, async (t) => {
    const { directory, launch } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["killed", "other"]);
    const other = SharedSessionBudget.open(directory, "other");
    const [child] = await launch("hold", ["killed"]);
    const held = reply(child!);
    child!.send("go");
    assert.equal(await held, true);
    assert.equal(await kill(child!), "SIGKILL");
    assert.equal(other.available.sessions, 4);
    assert.equal(other.residual.unreported, 1);
    refuses(() => SharedSessionBudget.open(directory, "killed"), "Budget job already claimed");
    assert.equal(other.reserveGroup(4), true);
    assert.equal(other.reserve(1), false);
  });

  test("competing pairs bind places and tokens together", limited, async (t) => {
    const { directory, together } = workspace(t);
    const jobs = Array.from({ length: 8 }, (_, i) => "job-" + i);
    // Tokens run out long before places. A pair needs two, so the last one must stay free.
    const budget = { ...settings, sessions: 1000, tokens: 101 };
    SharedSessionBudget.create(directory, budget, [...jobs, "observer"]);
    const granted = await together("drain-pairs", jobs);
    const pairs = records(directory).filter((row) => row.type === "reserve");
    assert.equal(pairs.length, 50);
    assert.ok(pairs.every((row) => row.width === 2 && row.share === 1 && row.direct === false));
    assert.deepEqual(
      granted,
      jobs.map((job) => pairs.filter((row) => row.job === job).length),
    );
    const observer = SharedSessionBudget.open(directory, "observer");
    assert.deepEqual(observer.available, { sessions: 900, tokens: 1 });
    assert.equal(observer.reservedTokens, 100);
    assert.equal(observer.residual.unreported, 100);
    assert.equal(observer.allocate(2), undefined);
    assert.equal(observer.allocate(1)?.tokensPerSession, 1);
  });

  test("an overrun in one process blocks a foreign ticket only without free tokens", limited, async (t) => {
    const { directory, launch } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["mine", "other"]);
    const budget = SharedSessionBudget.open(directory, "mine");
    const ticket = budget.allocate(1)!;
    assert.equal(ticket.tokensPerSession, 10);
    const [child] = await launch("overrun", ["other"]);
    assert.equal(await step(child!), 5);
    assert.deepEqual(budget.available, { sessions: 2, tokens: 30 });

    // 35 instead of 5 uses up exactly the free tokens. Both shares are still covered.
    assert.equal(await step(child!), true);
    assert.equal(budget.reservedTokens, 15);
    assert.equal(budget.funded, false);
    assert.equal(budget.allocate(1), undefined);
    assert.equal(ticket.funded, true);

    // 6 instead of 5 takes one token from the open share.
    assert.equal(await step(child!), false);
    assert.equal(budget.reservedTokens, 10);
    assert.equal(ticket.funded, false);

    // The place is still open for its one report, and unused tokens return.
    ticket.charge(4);
    assert.deepEqual(budget.available, { sessions: 2, tokens: 5 });
    assert.deepEqual(budget.residual, { unreported: 0, unknown: 0, overrun: 0 });
    refuses(() => ticket.charge(4), "Reservation already settled");
    assert.equal(budget.available.tokens, 5);
  });

  test("concurrent lower bounds bind the larger of share and known usage once", limited, async (t) => {
    const { directory, together } = workspace(t);
    const jobs = ["a", "b", "c", "d"];
    const budget = { ...settings, sessions: 8, tokens: 200 };
    SharedSessionBudget.create(directory, budget, [...jobs, "observer"]);
    assert.deepEqual(
      await together("partial", jobs),
      jobs.map(() => [10, "Reservation already settled"]),
    );
    // Per job, share 10 with 4 known binds 10, and share 10 with 17 known binds 17.
    const observer = SharedSessionBudget.open(directory, "observer");
    assert.deepEqual(observer.available, { sessions: 0, tokens: 200 - 4 * 27 });
    assert.equal(observer.reservedTokens, 4 * 6);
    assert.deepEqual(observer.residual, { unreported: 0, unknown: 8, overrun: 0 });
    assert.equal(records(directory).filter((row) => row.type === "charge").length, 8);
  });

  test("the open share of a killed process stays bound", limited, async (t) => {
    const { directory, launch } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["killed", "next"]);
    const [child] = await launch("crash", ["killed"]);
    assert.equal(await step(child!), 5);
    assert.equal(await kill(child!), "SIGKILL");
    refuses(() => SharedSessionBudget.open(directory, "killed"), "Budget job already claimed");

    const next = SharedSessionBudget.open(directory, "next");
    assert.deepEqual(next.available, { sessions: 3, tokens: 42 });
    assert.equal(next.reservedTokens, 5);
    // A report from another job counts as usage and does not settle the abandoned place.
    next.charge(2);
    assert.deepEqual(next.available, { sessions: 3, tokens: 40 });
    assert.deepEqual(next.residual, { unreported: 1, unknown: 0, overrun: 0 });
    assert.equal(next.allocate(3)?.tokensPerSession, 13);
    assert.equal(next.reservedTokens, 44);
  });

  test("killing a writer leaves neither a partial record nor a lock", limited, async (t) => {
    const { directory, launch } = workspace(t);
    const jobs = ["w0", "w1", "w2", "w3", "w4"];
    const tokens = 1_000_000;
    SharedSessionBudget.create(directory, { ...settings, tokens }, [...jobs, "other"]);
    const other = SharedSessionBudget.open(directory, "other");
    for (const [round, job] of jobs.entries()) {
      const [child] = await launch("write", [job]);
      const target = recordNames(directory).length + 5 + round * 3;
      child!.send("go");
      while (recordNames(directory).length < target) {
        if (child!.exitCode !== null || child!.signalCode !== null || t.signal.aborted)
          throw new Error("Writer stopped before the next record");
        await delay(1);
      }
      assert.equal(await kill(child!), "SIGKILL");
      // The kill lands at a random point, so an interrupted copy is also placed by hand.
      writeFileSync(join(directory, randomUUID() + ".tmp"), '{"id":');
      other.charge(1);
      const charges = records(directory).filter((row) => row.type === "charge").length;
      assert.equal(other.available.tokens, tokens - charges);
    }
  });

  const operations: Record<string, (budget: SharedSessionBudget, ticket: BudgetReservation) => unknown> = {
    available: (budget) => budget.available,
    funded: (budget) => budget.funded,
    reservedTokens: (budget) => budget.reservedTokens,
    residual: (budget) => budget.residual,
    canReserve: (budget) => budget.canReserve(1),
    reserve: (budget) => budget.reserve(1),
    reserveGroup: (budget) => budget.reserveGroup(1),
    allocate: (budget) => budget.allocate(1),
    charge: (budget) => budget.charge(1),
    "ticket funded": (_, ticket) => ticket.funded,
    "ticket charge": (_, ticket) => ticket.charge(1),
  };
  const names = Object.keys(operations);
  // Record 0 is the budget. Every name adds a claim, then every name adds a ticket. The last record is
  // a direct reservation of the first job.
  const last = 2 * names.length + 1;

  /** One instance with its own ticket per operation, because the first failure closes an instance. */
  function openAll(directory: string) {
    const budget = { ...settings, sessions: names.length + 9, tokens: 200 };
    SharedSessionBudget.create(directory, budget, [...names, "late"]);
    const budgets = names.map((name) => SharedSessionBudget.open(directory, name));
    const tickets = budgets.map((each) => each.allocate(1, 5)!);
    assert.equal(budgets[0]!.reserve(1), true);
    for (const each of budgets) assert.equal(each.available.sessions, 8);
    assert.equal(records(directory).length, last + 1);
    return () =>
      names.forEach((name, i) => refuses(() => operations[name]!(budgets[i]!, tickets[i]!), UNAVAILABLE));
  }

  function rewrite(directory: string, from: number, to: number, change: Record<string, unknown>) {
    const row = JSON.parse(readFileSync(recordFile(directory, from), "utf8"));
    writeFileSync(recordFile(directory, to), JSON.stringify({ ...row, ...change }), { mode: 0o600 });
  }
  const damage: Record<string, (directory: string) => void> = {
    "public directory": (directory) => chmodSync(directory, 0o755),
    "public record": (directory) => chmodSync(recordFile(directory, 0), 0o644),
    "symlinked record": (directory) => {
      const path = recordFile(directory, 3);
      renameSync(path, path + ".tmp");
      symlinkSync(path + ".tmp", path);
    },
    "symlinked directory": (directory) => {
      renameSync(directory, directory + "-real");
      symlinkSync(directory + "-real", directory);
    },
    "missing budget": (directory) => rmSync(recordFile(directory, 0)),
    "missing record": (directory) => rmSync(recordFile(directory, 3)),
    "missing last record": (directory) => rmSync(recordFile(directory, last)),
    "last record taken by a new job": (directory) => {
      rmSync(recordFile(directory, last));
      SharedSessionBudget.open(directory, "late");
    },
    "reservation moved to another job": (directory) => rewrite(directory, last, last, { job: names[1] }),
    "shortened record": (directory) =>
      truncateSync(recordFile(directory, 3), statSync(recordFile(directory, 3)).size - 1),
    "foreign record": (directory) => rewrite(directory, 3, 3, { id: randomUUID() }),
    "copied record": (directory) =>
      copyFileSync(recordFile(directory, last), recordFile(directory, last + 1)),
    "repeated claim": (directory) => rewrite(directory, 3, last + 1, { sequence: last + 1 }),
    // 129 tokens would cover this one, but only 8 places are left.
    "excessive reservation": (directory) =>
      rewrite(directory, last, last + 1, { sequence: last + 1, width: 9, limit: 1, share: 1 }),
    "missing directory": (directory) => rmSync(directory, { recursive: true }),
  };
  for (const [kind, harm] of Object.entries(damage)) {
    test("every operation refuses a " + kind + " and stays closed", (t) => {
      const { parent, directory } = workspace(t);
      const allRefuse = openAll(directory);
      const intact = join(parent, "intact");
      cpSync(directory, intact, { recursive: true });

      harm(directory);
      allRefuse();

      rmSync(directory, { recursive: true, force: true });
      cpSync(intact, directory, { recursive: true });
      // Node 22.24.0 can use the process umask when copying a directory.
      chmodSync(directory, 0o700);
      allRefuse();
      // A new job shows that the restored records were valid all along.
      assert.equal(SharedSessionBudget.open(directory, "late").available.sessions, 8);
    });
  }

  test("an old instance never spends from a recreated budget", (t) => {
    const { directory } = workspace(t);
    // Both logs match except for the budget ID.
    const oldRefuse = openAll(directory);
    rmSync(directory, { recursive: true });
    openAll(directory);
    const before = records(directory);
    oldRefuse();
    assert.deepEqual(records(directory), before);
    assert.equal(SharedSessionBudget.open(directory, "late").available.sessions, 8);
  });

  test("an old ticket never adopts a valid replacement", (t) => {
    const { directory } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["a", "b", "late"]);
    const a = SharedSessionBudget.open(directory, "a");
    SharedSessionBudget.open(directory, "b");
    const ticket = a.allocate(1, 5)!;
    rewrite(directory, 3, 3, { job: "b" });
    // A new reader cannot notice the change, because the new record follows every rule.
    assert.equal(SharedSessionBudget.open(directory, "late").reservedTokens, 5);
    const before = records(directory);
    refuses(() => ticket.charge(5), UNAVAILABLE);
    refuses(() => ticket.funded, UNAVAILABLE);
    assert.deepEqual(records(directory), before);
  });

  type Change = [from: number, to: number, change: Record<string, unknown>];

  /**
   * Records 1 and 2 are the claims of a and b. Record 3 is a ticket of a with share 4. Records 4 (b, share 11),
   * 5 (a, share 11) and 6 (a, share 12) are direct. Record 7 settles record 4 with 3 tokens.
   */
  function changed(t: TestContext, [from, to, change]: Change): string {
    const { directory } = workspace(t);
    SharedSessionBudget.create(directory, settings, ["a", "b", "late"]);
    const a = SharedSessionBudget.open(directory, "a");
    const b = SharedSessionBudget.open(directory, "b");
    assert.equal(a.allocate(1, 4)?.tokensPerSession, 4);
    for (const budget of [b, a, a]) assert.equal(budget.reserve(1), true);
    b.charge(3);
    assert.deepEqual([a.reservedTokens, a.available.tokens], [27, 20]);
    rewrite(directory, from, to, change);
    return directory;
  }

  // A new job has no earlier view of the log, so only the content of the records can give these away.
  const invalid: Record<string, Change> = {
    "an older format": [0, 0, { version: 1 }],
    "no format": [0, 0, { version: undefined }],
    "a reservation that the policy forbids": [0, 0, { budget: { ...settings, unknown: "stop" } }],
    "a share above its limit": [3, 3, { share: 5 }],
    "a limit below its share": [3, 3, { limit: 3 }],
    "a share that was never offered": [5, 5, { share: 10 }],
    "no share": [5, 5, { share: undefined }],
    "no limit": [5, 5, { limit: undefined }],
    "no reservation kind": [3, 3, { direct: undefined }],
    "a second report for one place": [7, 8, { sequence: 8 }],
    "a report for a foreign ticket": [7, 8, { sequence: 8, ticket: 3 }],
    "a report for a foreign direct place": [7, 8, { sequence: 8, ticket: 5 }],
    "a report that skips the oldest direct place": [7, 8, { sequence: 8, job: "a", ticket: 6 }],
    "a report that hides its open place": [7, 8, { sequence: 8, job: "a", ticket: null }],
    "a report for an unknown reservation": [7, 8, { sequence: 8, ticket: 99 }],
    "a report before the claim": [7, 8, { sequence: 8, job: "late", ticket: null }],
    "no ticket field": [7, 8, { sequence: 8, ticket: undefined }],
    "no total field": [7, 8, { sequence: 8, ticket: null, tokens: undefined }],
    "no lower bound field": [7, 8, { sequence: 8, ticket: null, known: undefined }],
    "a lower bound beside a total": [7, 8, { sequence: 8, ticket: null, known: 3 }],
    "a negative total": [7, 8, { sequence: 8, ticket: null, tokens: -1 }],
  };
  for (const [kind, change] of Object.entries(invalid)) {
    test("a new job refuses " + kind, (t) => {
      const directory = changed(t, change);
      refuses(() => SharedSessionBudget.open(directory, "late"), UNAVAILABLE);
    });
  }

  test("a new job accepts the valid neighbors of these records", (t) => {
    const valid: [Change, number][] = [
      // Usage of b without a place, then 3 tokens for the ticket and for the oldest direct place of a.
      [[7, 8, { sequence: 8, ticket: null }], 17],
      [[7, 8, { sequence: 8, job: "a", ticket: 3 }], 21],
      [[7, 8, { sequence: 8, job: "a", ticket: 5 }], 28],
    ];
    for (const [change, tokens] of valid)
      assert.equal(SharedSessionBudget.open(changed(t, change), "late").available.tokens, tokens);
  });
}

const [marker, action, directory, job] = process.argv.slice(2);
if (marker === CHILD) {
  const prepare = action && Object.hasOwn(actions, action) ? actions[action] : undefined;
  if (!process.send || !prepare || !directory || !job) throw new Error("Invalid child arguments");
  const work = prepare(directory, job);
  // This listener keeps the child alive until the parent disconnects or kills it.
  process.on("message", () => process.send!(work()));
  process.send("ready");
} else register();
