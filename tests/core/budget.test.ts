import assert from "node:assert/strict";
import { allocateRunBudget, SerialBudget } from "../../src/core/budget.ts";
import { test } from "node:test";
import {
  combineExit,
  matrixGate,
  SessionBudget,
  classifyInterval,
  pairedDelta,
  usageTotals,
  type Budget,
} from "../../src/index.ts";

const settings: Budget = { sessions: 5, tokens: 50, secondsPerSession: 8, unknown: "warn" };

test("reserve a group before allowing optional pairs", () => {
  const coordinator = new SessionBudget(settings);
  assert.equal(coordinator.reserveGroup(6), false);
  assert.equal(coordinator.available.sessions, 5);
  assert.equal(coordinator.reserveGroup(4), true);
  assert.equal(coordinator.reserve(2), false);
  assert.equal(coordinator.available.sessions, 1);
  assert.equal(coordinator.reserve(1), true);
  assert.equal(coordinator.reserve(1), false);
  assert.equal(new SessionBudget({ ...settings, unknown: "stop" }).reserve(1), false);
});

test("absent prices remain unknown, and an exhausted allowance blocks new reservations", () => {
  const budget = new SessionBudget(settings);
  assert.equal(usageTotals([]).dollars, null);
  assert.throws(() => budget.charge(-1));
  assert.throws(() => budget.charge(NaN));
  budget.charge(50);
  assert.equal(budget.reserve(1), false);
  assert.equal(budget.available.tokens, 0);
});

test("gate order is independent of arrival order", () => {
  assert.equal(combineExit(0, 3, 1, 4, 2), 2);
  assert.equal(combineExit(2, 4, 1, 3, 0), 2);
  assert.equal(combineExit(3, 4, 1), 4);
  assert.equal(combineExit(3, 1), 1);
  assert.equal(combineExit(0, 3), 3);
  assert.equal(combineExit(0), 0);
});

test("trusted matrix IDs, missing cells and explicit retry chains", () => {
  const expected = [
    { id: "node-22", required: true },
    { id: "node-24", required: false },
  ];
  const current = { id: "node-22", attempt: 1, exit: 0 as const };
  const retry = { id: "node-22", attempt: 2, replaces: 1, exit: 0 as const };
  assert.equal(matrixGate([], []), 2);
  assert.equal(matrixGate(expected, []), 3);
  assert.equal(matrixGate(expected, [current]), 0);
  assert.equal(matrixGate(expected, [current, current]), 2);
  assert.equal(matrixGate(expected, [{ ...current, id: "other" }]), 2);
  assert.equal(matrixGate(expected, [retry]), 2);
  assert.equal(matrixGate(expected, [{ ...current, attempt: 2 }]), 2);
  assert.equal(matrixGate(expected, [{ ...current, exit: 1 }, retry]), 1);
  assert.equal(matrixGate(expected, [{ ...current, exit: 4 }, retry]), 4);
  assert.equal(
    matrixGate(expected, [
      { ...current, exit: 2 },
      { ...retry, attempt: 3 },
    ]),
    2,
  );
  assert.equal(matrixGate(expected, [retry, { ...current, exit: 2 }]), 0);
  assert.equal(matrixGate(expected, [current, { ...current, id: "node-24", exit: 1 }]), 0);
});

test("binary paired arithmetic and independent-task thresholds", () => {
  assert.deepEqual(pairedDelta([]), { better: 0, worse: 0, tie: 0, incomplete: 0, complete: 0, delta: null });
  const base = { lower: 0.11, upper: 0.12, margin: 0.1, independentTasks: 8, minimumTasks: 8 };
  assert.equal(classifyInterval(base), "advantage");
  assert.equal(classifyInterval({ ...base, independentTasks: 1 }), "open");
  assert.equal(classifyInterval({ ...base, lower: 0.1 }), "open");
  assert.equal(classifyInterval({ ...base, lower: -0.2, upper: -0.11 }), "practical-disadvantage");
  assert.equal(classifyInterval({ ...base, lower: -0.2, upper: -0.1 }), "disadvantage");
  assert.equal(classifyInterval({ ...base, lower: -0.2, upper: 0 }), "open");
  assert.throws(() => classifyInterval({ ...base, lower: 0.4 }));
});

test("ticket amounts are distinct from the balance available for new work", () => {
  const group = new SessionBudget({ ...settings, sessions: 6, tokens: 600 });
  const ticket = group.allocate(6)!;
  assert.equal(ticket.tokensPerSession, 100);
  assert.deepEqual(group.available, { sessions: 0, tokens: 0 });
  assert.equal(group.funded, false);
  assert.equal(ticket.funded, true);
  ticket.charge(101);
  assert.equal(ticket.funded, false);
  assert.equal(group.reservedTokens, 500);
});

test("refund only confirmed unused tokens and keep any unmeasured share", () => {
  for (const [tokens, lower, available, reserved] of [
    [null, undefined, 40, 10],
    [null, 0, 40, 10],
    [null, 4, 40, 6],
    [null, 30, 20, 0],
    [4, undefined, 46, 0],
  ] as const) {
    const pool = new SessionBudget(settings);
    const grant = pool.allocate(1)!;
    assert.equal(grant.tokensPerSession, 10);
    grant.charge(tokens, lower);
    assert.equal(grant.funded, false);
    assert.equal(pool.available.tokens, available);
    assert.equal(pool.reservedTokens, reserved);
    assert.throws(() => grant.charge(0), /settled/);
  }
});

test("invalid amounts, incompatible reports or tiny budgets never give extra permits", () => {
  const pool = new SessionBudget({ ...settings, tokens: 3 });
  assert.equal(pool.allocate(4), undefined);
  assert.equal(pool.allocate(1, 0), undefined);
  assert.equal(pool.allocate(0), undefined);
  const ticket = pool.allocate(3)!;
  assert.equal(ticket.tokensPerSession, 1);
  for (const n of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => ticket.charge(n), /Invalid token/);
    assert.throws(() => ticket.charge(null, n), /Invalid token/);
  }
  assert.throws(() => ticket.charge(1, 1), /Invalid token/);
  assert.equal(pool.reservedTokens, 3);
  assert.equal(pool.available.sessions, 2);
  ticket.charge(null, 1);
  ticket.charge(null);
  ticket.charge(0);
  assert.equal(pool.reservedTokens, 1);
  assert.equal(pool.available.tokens, 1);
});

test("late and direct claims cannot settle another ticket's share", () => {
  const pool = new SessionBudget(settings);
  const main = pool.allocate(1)!;
  const small = pool.allocate(1, 4)!;
  assert.equal(pool.available.tokens, 36);
  small.charge(4);
  assert.equal(pool.available.tokens, 36);
  assert.equal(pool.reservedTokens, 10);
  assert.ok(main.funded);
  assert.ok(pool.reserveGroup(1));
  pool.charge(4);
  assert.equal(pool.reservedTokens, 10);
  assert.equal(pool.available.tokens, 32);
  main.charge(12);
  assert.equal(pool.available.tokens, 30);
  assert.equal(pool.reservedTokens, 0);
});

test("large or small unbound balances cover an excess only once", () => {
  for (const excess of [1, 10, 11]) {
    const budget = new SessionBudget({ ...settings, sessions: 3, tokens: 30 });
    const first = budget.allocate(1)!;
    const pending = budget.allocate(1)!;
    first.charge(10 + excess);
    assert.equal(pending.funded, excess <= 10);
    assert.equal(budget.available.tokens, Math.max(0, 10 - excess));
  }
});

test("local serial work retains its full allowance and equal pair targets", () => {
  const local = new SerialBudget({ ...settings, sessions: 40, tokens: 500000 });
  const group = allocateRunBudget(local, undefined, 2)!;
  assert.equal(group.tokensPerSession, 500000);
  group.charge(null, 150);
  assert.equal(group.tokensPerSession, 499850);
  group.charge(50);
  assert.equal(group.funded, false);
  const pair = allocateRunBudget(local, undefined, 2, true)!;
  assert.equal(pair.tokensPerSession, 249900);
  pair.charge(null, 500);
  assert.equal(local.available.tokens, 0);
  assert.ok(pair.funded);
  assert.equal(pair.tokensPerSession, 249900);
  pair.charge(300);
  assert.equal(local.available.tokens, 249600);
  assert.equal(pair.funded, false);
});

test("a shared coordinator caps the whole local group without blocking held work", () => {
  const local = new SerialBudget(settings);
  const shared = new SessionBudget({ ...settings, tokens: 1000 });
  const group = allocateRunBudget(local, shared, 2)!;
  assert.equal(group.tokensPerSession, 25);
  assert.equal(shared.reservedTokens, 50);
  assert.equal(group.funded, true);
  group.charge(26);
  assert.equal(group.funded, false);
  assert.equal(shared.available.tokens, 949);
  const whole = new SessionBudget({ ...settings, sessions: 2 });
  const pair = allocateRunBudget(new SerialBudget(settings), whole, 2, true)!;
  assert.equal(whole.available.tokens, 0);
  assert.equal(pair.funded, true);
  pair.charge(null, 4);
  assert.equal(whole.reservedTokens, 46);
  assert.equal(pair.funded, true);
  pair.charge(10);
  assert.equal(whole.available.tokens, 15);
  assert.equal(whole.reservedTokens, 21);
});

test("a refused shared claim leaves local places intact", () => {
  const local = new SerialBudget(settings);
  for (const shared of [
    new SessionBudget({ ...settings, unknown: "stop" }),
    new SessionBudget({ ...settings, tokens: 1 }),
    new SessionBudget({ ...settings, sessions: 1 }),
  ]) {
    assert.equal(allocateRunBudget(local, shared, 2, true), undefined);
    assert.deepEqual(local.available, { sessions: 5, tokens: 50 });
  }
});

test("optional work cannot consume local shares held for outstanding required sessions", () => {
  for (const amount of [37500, 40000]) {
    const local = new SerialBudget({ ...settings, sessions: 40, tokens: 100000 });
    const shared = new SessionBudget({ ...settings, sessions: 40, tokens: 500000 });
    const required = allocateRunBudget(local, shared, 6)!;
    assert.equal(required.tokensPerSession, 12500);
    assert.equal(local.available.tokens, 25000);
    assert.ok(required.funded);
    required.charge(amount);
    assert.equal(required.funded, amount === 37500);
    assert.deepEqual(local.available, { sessions: 34, tokens: 0 });
    assert.equal(local.canReserve(1), false);
    const old = shared.available;
    assert.equal(allocateRunBudget(local, shared, 1), undefined);
    assert.deepEqual(shared.available, old);
  }
});

test("a local group releases only measured savings and retains incomplete shares", () => {
  const local = new SerialBudget({ ...settings, sessions: 4, tokens: 40 });
  const shared = new SessionBudget({ ...settings, sessions: 8, tokens: 80 });
  const group = allocateRunBudget(local, shared, 3)!;
  assert.equal(group.tokensPerSession, 10);
  assert.equal(local.available.tokens, 10);
  group.charge(4);
  assert.equal(local.available.tokens, 16);
  group.charge(null, 3);
  assert.equal(local.available.tokens, 16);
  assert.equal(group.funded, true);
  group.charge(12);
  assert.equal(local.available.tokens, 14);
  assert.equal(group.funded, false);
  const last = allocateRunBudget(local, shared, 1)!;
  assert.equal(last.tokensPerSession, 10);
  assert.equal(local.available.tokens, 4);
  last.charge(2);
  assert.equal(local.available.tokens, 12);
});
