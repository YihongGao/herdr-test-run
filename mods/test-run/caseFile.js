export const STATUSES = ["pending", "pass", "fail", "skip"];
export const SUPPORTED_VERSION = 1;

export function parseCaseFile(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${e.message}` };
  }
  const error = validate(doc);
  return error ? { ok: false, error } : { ok: true, doc };
}

function validate(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return "The file must hold a JSON object.";
  if (doc.version !== SUPPORTED_VERSION) return `Unsupported version ${JSON.stringify(doc.version)}; this mod reads version ${SUPPORTED_VERSION}.`;
  if (typeof doc.title !== "string" || !doc.title) return "\"title\" must be a non-empty string.";
  if (doc.context !== undefined && doc.context !== null && typeof doc.context !== "string") return "\"context\" must be a string.";
  if (!Array.isArray(doc.cases)) return "\"cases\" must be an array.";
  const seen = new Set();
  for (const [i, c] of doc.cases.entries()) {
    const where = `cases[${i}]`;
    if (!c || typeof c !== "object") return `${where} must be an object.`;
    if (typeof c.id !== "string" || !c.id) return `${where}.id must be a non-empty string.`;
    if (seen.has(c.id)) return `Duplicate case id "${c.id}".`;
    seen.add(c.id);
    if (typeof c.title !== "string" || !c.title) return `${where}.title must be a non-empty string.`;
    if (c.purpose !== undefined && c.purpose !== null && typeof c.purpose !== "string") return `${where}.purpose must be a string.`;
    if (!Array.isArray(c.steps)) return `${where}.steps must be an array.`;
    for (const [j, s] of c.steps.entries()) {
      if (!s || typeof s.action !== "string" || typeof s.expected !== "string") {
        return `${where}.steps[${j}] needs "action" and "expected" strings.`;
      }
    }
    if (c.status !== undefined && !STATUSES.includes(c.status)) return `${where}.status must be one of ${STATUSES.join(", ")}.`;
    if (c.note !== undefined && typeof c.note !== "string") return `${where}.note must be a string.`;
  }
  return null;
}

export function statusOf(c) {
  return c.status ?? "pending";
}

export function summarize(doc) {
  const counts = { pass: 0, fail: 0, skip: 0, pending: 0 };
  for (const c of doc.cases) counts[statusOf(c)]++;
  return { ...counts, total: doc.cases.length };
}

// What the pane does after a mark: open the next untested case, put the cursor in
// the note (a failed case with no note yet), or stay (the mark was cleared).
export function afterMark(status, note) {
  if (status === "pending") return "stay";
  if (status === "fail" && !(note ?? "").trim()) return "note";
  return "advance";
}

export function nextPending(cases, fromId) {
  const start = cases.findIndex((c) => c.id === fromId);
  for (let k = 1; k <= cases.length; k++) {
    const c = cases[(start + k + cases.length) % cases.length];
    if (c.id !== fromId && statusOf(c) === "pending") return c;
  }
  return undefined;
}

// The page a pane opens on: the index until something is marked, then the first untested case.
export function openingPage(cases) {
  if (cases.every((c) => statusOf(c) === "pending")) return null;
  return cases.find((c) => statusOf(c) === "pending")?.id ?? null;
}

export function groupCases(doc) {
  const groups = [];
  const byName = new Map();
  for (const c of doc.cases) {
    const name = c.group ?? "";
    let g = byName.get(name);
    if (!g) {
      g = { name, cases: [] };
      byName.set(name, g);
      groups.push(g);
    }
    g.cases.push(c);
  }
  return groups;
}

// edits: Map<caseId, { status?, note? }>; cases the agent removed are dropped.
export function applyEdits(doc, edits, submittedAt) {
  const cases = doc.cases.map((c) => {
    const e = edits.get(c.id);
    if (!e) return c;
    const next = { ...c };
    if (e.status !== undefined) next.status = e.status;
    if (e.note !== undefined) next.note = e.note;
    return next;
  });
  const next = { ...doc, cases };
  if (submittedAt !== undefined) next.submittedAt = submittedAt;
  return next;
}

export function serialize(doc) {
  return JSON.stringify(doc, null, 2) + "\n";
}

export function failedWithoutNote(doc) {
  return doc.cases.filter((c) => statusOf(c) === "fail" && !(c.note ?? "").trim());
}

const NOTE_EXCERPT_CHARS = 80;
const LISTED_FAILURES = 10;

function excerpt(text) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > NOTE_EXCERPT_CHARS ? `${flat.slice(0, NOTE_EXCERPT_CHARS - 1)}…` : flat;
}

// One line: a newline would reach the agent's prompt as Enter.
export function submitMessage(path, doc) {
  const s = summarize(doc);
  const verb = doc.submittedAt ? "resubmitted" : "submitted";
  let message = `[test-run] Results ${verb}: ${path} (passed ${s.pass}/${s.total}, failed ${s.fail}, skipped ${s.skip}, pending ${s.pending}).`;
  const failed = doc.cases.filter((c) => statusOf(c) === "fail");
  if (failed.length) {
    const listed = failed.slice(0, LISTED_FAILURES).map((c) => `${c.id} "${excerpt(c.note ?? "")}"`).join("; ");
    const more = failed.length > LISTED_FAILURES ? `; +${failed.length - LISTED_FAILURES} more in the file` : "";
    message += ` Failed: ${listed}${more}.`;
  }
  const pending = doc.cases.filter((c) => statusOf(c) === "pending");
  if (pending.length) message += ` Pending: ${pending.map((c) => c.id).join(", ")}.`;
  return message;
}

// io: { read(path) -> Promise<string|null>, write(path, text, expected) -> Promise, rejecting when the file changed since `expected` }
export async function saveEdits(io, path, edits, { submittedAt, attempts = 3 } = {}) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    const text = await io.read(path);
    if (text === null) return { ok: false, error: "The case file no longer exists." };
    const parsed = parseCaseFile(text);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const doc = applyEdits(parsed.doc, edits, submittedAt);
    try {
      await io.write(path, serialize(doc), text);
      return { ok: true, doc };
    } catch (e) {
      lastError = e;
    }
  }
  return { ok: false, error: `Could not save after ${attempts} tries: ${String(lastError)}` };
}
