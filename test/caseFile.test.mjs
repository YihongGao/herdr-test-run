import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCaseFile, summarize, groupCases, applyEdits, serialize,
  failedWithoutNote, submitMessage, saveEdits, nextPending, openingPage, afterMark,
} from "../mods/test-run/caseFile.js";

const base = () => ({
  version: 1,
  title: "Demo",
  extra: { keep: true },
  cases: [
    { id: "C1", group: "Main", title: "one", steps: [{ action: "a", expected: "b" }], status: "pending", custom: 1 },
    { id: "C2", group: "Edge", title: "two", steps: [] },
    { id: "C3", group: "Main", title: "three", steps: [], status: "fail", note: "" },
  ],
});

test("parse accepts a valid file and rejects bad ones with a reason", () => {
  assert.equal(parseCaseFile(JSON.stringify(base())).ok, true);
  const withText = { ...base(), context: "Goal", cases: [{ id: "A", title: "x", purpose: "why", steps: [] }] };
  assert.equal(parseCaseFile(JSON.stringify(withText)).ok, true);
  const bad = [
    ["{", /Not valid JSON/],
    [JSON.stringify({ ...base(), version: 2 }), /Unsupported version/],
    [JSON.stringify({ ...base(), title: "" }), /title/],
    [JSON.stringify({ ...base(), cases: [{ id: "A", title: "x", steps: [] }, { id: "A", title: "y", steps: [] }] }), /Duplicate case id "A"/],
    [JSON.stringify({ ...base(), cases: [{ id: "A", title: "x", steps: [{ action: "a" }] }] }), /steps\[0\]/],
    [JSON.stringify({ ...base(), cases: [{ id: "A", title: "x", steps: [], status: "done" }] }), /status must be one of/],
    [JSON.stringify({ ...base(), context: ["goal"] }), /"context" must be a string/],
    [JSON.stringify({ ...base(), cases: [{ id: "A", title: "x", steps: [], purpose: 1 }] }), /purpose must be a string/],
  ];
  for (const [text, re] of bad) {
    const r = parseCaseFile(text);
    assert.equal(r.ok, false, text);
    assert.match(r.error, re);
  }
});

test("summary treats a missing status as pending", () => {
  const s = summarize(base());
  assert.deepEqual(s, { pass: 0, fail: 1, skip: 0, pending: 2, total: 3 });
});

test("submit message carries failed notes and pending ids on one line", () => {
  const doc = base();
  doc.cases[2].note = "Total did not\nupdate";
  assert.equal(
    submitMessage("/x.json", doc),
    '[test-run] Results submitted: /x.json (passed 0/3, failed 1, skipped 0, pending 2). Failed: C3 "Total did not update". Pending: C1, C2.',
  );
  assert.match(submitMessage("/x.json", { ...doc, submittedAt: "2026-12-10T00:00:00Z" }), /^\[test-run\] Results resubmitted:/);
});

test("submit message shortens long notes and long lists", () => {
  const cases = Array.from({ length: 12 }, (_, i) => ({ id: `F${i}`, title: "t", steps: [], status: "fail", note: "x".repeat(100) }));
  const message = submitMessage("/x.json", { version: 1, title: "T", cases });
  assert.ok(!message.includes("\n"));
  assert.match(message, new RegExp(`F0 "${"x".repeat(79)}…"`));
  assert.match(message, /F9 "x+…"; \+2 more in the file\./);
  assert.ok(!message.includes("F10"));
});

test("nextPending looks after the current case and wraps around", () => {
  const cases = ["pass", "pending", "pass", "pending", "pass"].map((status, i) => ({ id: `C${i}`, status }));
  assert.equal(nextPending(cases, "C2")?.id, "C3");
  assert.equal(nextPending(cases, "C3")?.id, "C1");
  assert.equal(nextPending(cases.map((c) => ({ ...c, status: "pass" })), "C0"), undefined);
});

test("a pane opens on the overview until something is marked, then on the first untested case", () => {
  const cases = (...statuses) => statuses.map((status, i) => ({ id: `C${i}`, status }));
  assert.equal(openingPage(cases("pending", "pending")), null);
  assert.equal(openingPage(cases("pass", "pending", "pending")), "C1");
  assert.equal(openingPage(cases("pass", "fail")), null);
});

test("groups keep first-appearance order", () => {
  assert.deepEqual(groupCases(base()).map((g) => [g.name, g.cases.map((c) => c.id)]), [["Main", ["C1", "C3"]], ["Edge", ["C2"]]]);
});

test("applyEdits touches only status, note and submittedAt, keeping unknown fields", () => {
  const edits = new Map([["C1", { status: "pass" }], ["C2", { note: "hi" }], ["GONE", { status: "pass" }]]);
  const next = applyEdits(base(), edits, "2026-12-10T00:00:00Z");
  const expected = base();
  expected.cases[0].status = "pass";
  expected.cases[1].note = "hi";
  expected.submittedAt = "2026-12-10T00:00:00Z";
  assert.deepEqual(next, expected);
});

test("failed cases need a note", () => {
  assert.deepEqual(failedWithoutNote(base()).map((c) => c.id), ["C3"]);
});

function memoryIo(initial) {
  const io = { text: initial, writes: 0, beforeWrite: null };
  io.read = async () => io.text;
  io.write = async (_p, text, expected) => {
    if (io.beforeWrite) { const hook = io.beforeWrite; io.beforeWrite = null; hook(); }
    if (io.text !== expected) throw new Error("stale snapshot");
    io.text = text;
    io.writes++;
  };
  return io;
}

test("saveEdits re-reads and keeps the agent's concurrent change", async () => {
  const io = memoryIo(serialize(base()));
  io.beforeWrite = () => {
    const doc = JSON.parse(io.text);
    doc.cases.push({ id: "C4", title: "added by agent", steps: [] });
    io.text = serialize(doc);
  };
  const r = await saveEdits(io, "/x.json", new Map([["C1", { status: "pass" }]]));
  assert.equal(r.ok, true);
  const saved = JSON.parse(io.text);
  assert.equal(saved.cases[0].status, "pass");
  assert.equal(saved.cases[3].id, "C4");
  assert.equal(io.writes, 1);
});

test("saveEdits gives up after the given attempts", async () => {
  const io = memoryIo(serialize(base()));
  io.write = async () => { throw new Error("stale snapshot"); };
  const r = await saveEdits(io, "/x.json", new Map(), { attempts: 3 });
  assert.equal(r.ok, false);
  assert.match(r.error, /after 3 tries/);
});

test("saveEdits refuses a broken file instead of overwriting it", async () => {
  const io = memoryIo("{ half written");
  const r = await saveEdits(io, "/x.json", new Map([["C1", { status: "pass" }]]));
  assert.equal(r.ok, false);
  assert.equal(io.text, "{ half written");
});

test("afterMark moves on unless a failed case still needs its note", () => {
  assert.equal(afterMark("pass", ""), "advance");
  assert.equal(afterMark("skip", ""), "advance");
  assert.equal(afterMark("fail", ""), "note");
  assert.equal(afterMark("fail", "  "), "note");
  assert.equal(afterMark("fail", "Cart emptied"), "advance");
  assert.equal(afterMark("pending", "anything"), "stay");
});
