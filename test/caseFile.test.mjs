import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCaseFile, summarize, progressLine, groupCases, applyEdits, serialize,
  failedWithoutNote, submitMessage, saveEdits,
} from "../mods/qa-checklist/caseFile.js";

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
  const bad = [
    ["{", /Not valid JSON/],
    [JSON.stringify({ ...base(), version: 2 }), /Unsupported version/],
    [JSON.stringify({ ...base(), title: "" }), /title/],
    [JSON.stringify({ ...base(), cases: [{ id: "A", title: "x", steps: [] }, { id: "A", title: "y", steps: [] }] }), /Duplicate case id "A"/],
    [JSON.stringify({ ...base(), cases: [{ id: "A", title: "x", steps: [{ action: "a" }] }] }), /steps\[0\]/],
    [JSON.stringify({ ...base(), cases: [{ id: "A", title: "x", steps: [], status: "done" }] }), /status must be one of/],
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
  assert.equal(progressLine(s), "Passed 0/3 · Failed 1 · Skipped 0 · Pending 2");
  assert.equal(submitMessage("/x.json", s), "[qa-checklist] Results submitted: /x.json (passed 0/3, failed 1, skipped 0, pending 2)");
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
