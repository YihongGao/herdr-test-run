import { test } from "node:test";
import assert from "node:assert/strict";
import { createSaveQueue } from "../mods/test-run/saveQueue.js";

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function recorder(results) {
  const calls = [];
  const gates = [];
  const runOnce = (submittedAt) => {
    calls.push(submittedAt);
    const gate = deferred();
    gates.push(gate);
    return gate.promise.then(() => results.shift() ?? { ok: true });
  };
  return { calls, gates, runOnce };
}

const startNow = (loop) => { loop(); };
const tick = () => new Promise((r) => setTimeout(r, 0));

test("a save on its own resolves with its result", async () => {
  const r = recorder([{ ok: true, n: 1 }]);
  const request = createSaveQueue(r.runOnce);
  const p = request(undefined, startNow);
  r.gates[0].resolve();
  assert.deepEqual(await p, { ok: true, n: 1 });
  assert.deepEqual(r.calls, [undefined]);
});

test("a submit made while a save runs is saved in the next round with its stamp", async () => {
  const r = recorder([{ ok: true, n: 1 }, { ok: true, n: 2 }]);
  const request = createSaveQueue(r.runOnce);
  const first = request(undefined, startNow);
  const submit = request("2026-12-10T00:00:00Z", startNow);
  r.gates[0].resolve();
  assert.deepEqual(await first, { ok: true, n: 1 });
  await tick();
  assert.deepEqual(r.calls, [undefined, "2026-12-10T00:00:00Z"]);
  r.gates[1].resolve();
  assert.deepEqual(await submit, { ok: true, n: 2 });
});

test("requests queued during one round share a single next round", async () => {
  const r = recorder([{ ok: true, n: 1 }, { ok: true, n: 2 }]);
  const request = createSaveQueue(r.runOnce);
  request(undefined, startNow);
  const a = request(undefined, startNow);
  const b = request("stamp", startNow);
  r.gates[0].resolve();
  await tick();
  r.gates[1].resolve();
  assert.deepEqual(await a, { ok: true, n: 2 });
  assert.deepEqual(await b, { ok: true, n: 2 });
  assert.deepEqual(r.calls, [undefined, "stamp"]);
});

test("a failed round fails the requests waiting behind it and drops their stamp", async () => {
  const r = recorder([{ ok: false, error: "conflict" }, { ok: true }]);
  const request = createSaveQueue(r.runOnce);
  const first = request(undefined, startNow);
  const submit = request("stamp", startNow);
  r.gates[0].resolve();
  assert.deepEqual(await first, { ok: false, error: "conflict" });
  assert.deepEqual(await submit, { ok: false, error: "conflict" });
  const later = request(undefined, startNow);
  r.gates[1].resolve();
  await later;
  assert.deepEqual(r.calls, [undefined, undefined]);
});

test("a save that throws counts as failed and does not block later saves", async () => {
  let calls = 0;
  const request = createSaveQueue(async () => {
    calls++;
    if (calls === 1) throw new Error("disk gone");
    return { ok: true };
  });
  assert.deepEqual(await request(undefined, startNow), { ok: false, error: "disk gone" });
  assert.deepEqual(await request(undefined, startNow), { ok: true });
});
