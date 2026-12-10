import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView, ScrollHandle } from "gpui-base";
import { props, theme, readTextFile, writeTextFile, watchFolder, hc, checking, nextCommand, terminals } from "herdr";
import {
  parseCaseFile, applyEdits, saveEdits, summarize, progressLine, groupCases, statusOf,
  failedWithoutNote, submitMessage,
} from "./caseFile.js";
import { EXAMPLE } from "./example.js";

const MARKS = { pass: "✓", fail: "✗", skip: "–", pending: "○" };
const KEY_TO_STATUS = { p: "pass", f: "fail", s: "skip" };
const NOTE_SAVE_DELAY_MS = 600;
const io = { read: (path) => readTextFile(path), write: (path, text, expected) => writeTextFile(path, text, expected) };

export default class QaChecklist extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.file = typeof p.file === "string" ? p.file : null;
    this.agentProp = typeof p.agent === "string" ? p.agent : null;
    this.doc = null;
    this.problem = null;
    this.edits = new Map();
    this.selected = null;
    this.collapsed = false;
    this.footer = null;
    this.saving = false;
    this.saveAgain = false;
    this.noteSeq = 0;
    this.noteFocused = false;
    this.rowIndex = new Map();
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.note = InputState.new({ placeholder: "Note (required when failed)" });
    this.note.on("change", (_e, cx) => this.onNoteChange(cx));
    this.note.on("submit", (_e, cx) => { this.note.blur(); this.handle.focus(); cx.notify(); });
    this.note.on("focus", (_e, cx) => { this.noteFocused = true; cx.notify(); });
    this.note.on("blur", (_e, cx) => { this.noteFocused = false; cx.notify(); });

    if (checking()) {
      this.doc = EXAMPLE;
      this.file = "/example.json";
      this.select("C1");
      return;
    }
    if (!this.file) {
      this.problem = "No case file. Open this pane with props { \"file\": \"/absolute/path.json\" }.";
      return;
    }
    cx.spawn(async (cx) => { await this.reload(cx); this.watch(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") { this.handle.focus(); cx.notify(); }
      }
    });
  }

  async close() {
    this.watcher?.cancel();
  }

  folderOf(path) {
    const i = path.lastIndexOf("/");
    return i > 0 ? path.slice(0, i) : "/";
  }

  watch(cx) {
    const dir = this.folderOf(this.file);
    cx.spawn(async (cx) => {
      for (;;) {
        this.watcher = watchFolder(dir);
        let changed;
        try { changed = await this.watcher; } catch (e) { this.problem = `Cannot watch ${dir}: ${String(e)}`; cx.notify(); return; }
        if (changed.some((p) => p === this.file || p === dir)) await this.reload(cx);
      }
    });
  }

  async reload(cx) {
    const text = await readTextFile(this.file);
    if (text === null) {
      this.problem = `Case file not found: ${this.file}`;
    } else {
      const parsed = parseCaseFile(text);
      if (parsed.ok) {
        this.doc = parsed.doc;
        this.problem = null;
        this.keepSelectionValid();
      } else {
        this.problem = this.doc ? `${parsed.error} Showing the last good version.` : parsed.error;
      }
    }
    cx.notify();
  }

  view() {
    return this.doc ? applyEdits(this.doc, this.edits) : null;
  }

  keepSelectionValid() {
    const cases = this.view().cases;
    if (cases.some((c) => c.id === this.selected)) return;
    const next = cases.find((c) => statusOf(c) === "pending") ?? cases[0];
    this.select(next?.id ?? null);
  }

  select(id) {
    this.selected = id;
    this.collapsed = false;
    const c = this.view()?.cases.find((x) => x.id === id);
    this.note.set_value(c?.note ?? "");
    const index = this.rowIndex.get(id);
    if (index !== undefined) this.scroll.scroll_to_item(index);
  }

  move(delta) {
    const cases = this.view().cases;
    const i = cases.findIndex((c) => c.id === this.selected);
    const next = cases[Math.min(cases.length - 1, Math.max(0, i + delta))];
    if (next) this.select(next.id);
  }

  edit(id, change, cx) {
    this.edits.set(id, { ...(this.edits.get(id) ?? {}), ...change });
    this.footer = null;
    this.save(cx);
  }

  mark(status, cx) {
    const c = this.view().cases.find((x) => x.id === this.selected);
    if (!c) return;
    const next = statusOf(c) === status ? "pending" : status;
    this.edit(c.id, { status: next }, cx);
    if (next === "fail") {
      this.note.focus();
    } else if (next !== "pending") {
      const after = this.view().cases.find((x) => statusOf(x) === "pending");
      if (after) this.select(after.id);
    }
    cx.notify();
  }

  onNoteChange(cx) {
    if (!this.selected) return;
    const id = this.selected;
    const seq = ++this.noteSeq;
    this.edits.set(id, { ...(this.edits.get(id) ?? {}), note: this.note.value() });
    cx.timer.after(NOTE_SAVE_DELAY_MS, (cx) => { if (seq === this.noteSeq) this.save(cx); });
    cx.notify();
  }

  save(cx, submittedAt) {
    if (this.saving) { this.saveAgain = true; return Promise.resolve(); }
    this.saving = true;
    return new Promise((resolve) => cx.spawn(async (cx) => {
      let result;
      do {
        this.saveAgain = false;
        const snapshot = new Map(this.edits);
        result = await saveEdits(io, this.file, snapshot, { submittedAt });
        submittedAt = undefined;
        if (result.ok) {
          this.doc = result.doc;
          for (const [id, change] of snapshot) if (this.edits.get(id) === change) this.edits.delete(id);
        } else {
          this.footer = { error: true, text: result.error };
        }
      } while (result.ok && this.saveAgain);
      this.saving = false;
      cx.notify();
      resolve(result);
    }));
  }

  submit(cx) {
    const view = this.view();
    if (!view) return;
    const missing = failedWithoutNote(view);
    if (missing.length) {
      this.footer = { error: true, text: `Add a note to every failed case first: ${missing.map((c) => c.id).join(", ")}` };
      this.select(missing[0].id);
      this.note.focus();
      cx.notify();
      return;
    }
    this.footer = { text: "Submitting…" };
    cx.notify();
    cx.spawn(async (cx) => {
      const saved = await this.save(cx, new Date().toISOString());
      if (!saved?.ok) return;
      const agent = this.agentProp ?? (typeof this.doc.agent === "string" ? this.doc.agent : null);
      if (!agent) {
        this.footer = { text: "Saved. No agent to notify: tell your agent the results are in the file." };
      } else {
        this.footer = await this.notify(agent, submitMessage(this.file, summarize(this.doc)));
      }
      cx.notify();
    });
  }

  async notify(agent, message) {
    const status = terminals().find((t) => t.address === agent)?.status;
    if (status === "working" || status === "blocked") {
      return { error: true, text: `${agent} is ${status}. Results are saved; submit again when it is ready.` };
    }
    const r = await hc(["send", agent, "--json", message]);
    if (r.code === 0) return { text: `Sent to ${agent}` };
    let detail = (r.stderr || r.stdout).trim();
    try { detail = JSON.parse(r.stdout || r.stderr).error?.message ?? detail; } catch {}
    return { error: true, text: `Results are saved, but ${agent} was not notified (${detail}). Ask your agent to read the file.` };
  }

  onKey(e, cx) {
    if (this.noteFocused) {
      if (e.key === "escape") { this.note.blur(); this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      return;
    }
    if (!this.doc) return;
    const k = e.keystroke;
    if (k === "shift-enter") this.submit(cx);
    else if (k === "j" || k === "down") this.move(1);
    else if (k === "k" || k === "up") this.move(-1);
    else if (k === "enter") this.collapsed = !this.collapsed;
    else if (KEY_TO_STATUS[k]) this.mark(KEY_TO_STATUS[k], cx);
    else if (k === "n") this.note.focus();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const view = this.view();
    const root = v_flex().id("qa-root").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13);
    if (!view) return root.p(16).child(this.banner(t, this.problem ?? "Loading…"));
    return root
      .child(this.header(t, view))
      .when(Boolean(this.problem), (el) => el.child(div().px(14).pb(8).child(this.banner(t, this.problem))))
      .child(this.list(t, view))
      .child(this.footerBar(t));
  }

  banner(t, text) {
    return div().p(10).rounded(6).border_1().border_color(t.ansi1).text_color(t.foreground).text_size(12).child(text);
  }

  header(t, view) {
    return v_flex().px(14).pt(12).pb(10).gap(3).border_b_1().border_color(t.border)
      .child(div().text_size(15).font_semibold().truncate().child(view.title))
      .when(typeof view.env === "string" && view.env !== "", (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate().child(view.env)))
      .child(div().text_size(12).text_color(t.muted).child(progressLine(summarize(view))));
  }

  list(t, view) {
    const rows = [];
    this.rowIndex = new Map();
    for (const g of groupCases(view)) {
      if (g.name) rows.push(div().id(`group-${rows.length}`).pt(10).pb(4).text_size(11.5).font_semibold().text_color(t.dim).child(g.name));
      for (const c of g.cases) {
        this.rowIndex.set(c.id, rows.length);
        rows.push(c.id === this.selected && !this.collapsed ? this.openCase(t, c) : this.caseRow(t, c, c.id === this.selected));
      }
    }
    return v_flex().id("qa-list").flex_1().min_h(0).px(12).pb(8).gap(6).overflow_y_scrollbar().track_scroll(this.scroll).children(rows);
  }

  markColor(t, status) {
    return status === "pass" ? t.ansi2 : status === "fail" ? t.ansi1 : t.dim;
  }

  titleLine(t, c) {
    const status = statusOf(c);
    return h_flex().gap(8).items_center().min_w(0)
      .child(div().w(14).font_semibold().text_color(this.markColor(t, status)).child(MARKS[status]))
      .child(div().text_color(t.dim).child(c.id))
      .child(div().flex_1().min_w(0).truncate().child(c.title));
  }

  caseRow(t, c, selected) {
    return div().id(`case-${c.id}`).px(10).py(6).rounded(6).border_1().border_color(selected ? t.accent : t.border)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.select(c.id); this.handle.focus(); cx.notify(); })
      .child(this.titleLine(t, c));
  }

  openCase(t, c) {
    const status = statusOf(c);
    const steps = c.steps.map((s, i) => `${i + 1}. ${s.action}\n   → ${s.expected}`).join("\n");
    const button = (id, label, value) => {
      const on = status === value;
      const color = this.markColor(t, value);
      return h_flex().id(`${id}-${c.id}`).h(28).px(14).items_center().rounded(6).border_1()
        .border_color(on ? color : t.input).bg(on ? t.selected : t.raised).text_size(12).font_medium()
        .text_color(on ? color : t.foreground).cursor_pointer().hover((s) => s.opacity(0.88))
        .on_click((_e, cx) => { this.select(c.id); this.mark(value, cx); this.handle.focus(); })
        .child(label);
    };
    return v_flex().id(`case-${c.id}`).p(10).gap(8).rounded(6).border_1().border_color(t.accent).bg(t.surface)
      .child(div().id(`case-title-${c.id}`).cursor_pointer().on_click((_e, cx) => { this.collapsed = true; cx.notify(); }).child(this.titleLine(t, c)))
      .when(typeof c.preconditions === "string" && c.preconditions !== "", (el) => el.child(
        v_flex().gap(2).child(div().text_size(11.5).text_color(t.dim).child("Before you start"))
          .child(TextView.markdown(`pre-${c.id}`, c.preconditions).text_size(12.5))))
      .when(c.steps.length > 0, (el) => el.child(TextView.markdown(`steps-${c.id}`, steps).text_size(12.5)))
      .child(h_flex().gap(8)
        .child(button("pass", "Pass", "pass"))
        .child(button("fail", "Fail", "fail"))
        .child(button("skip", "Skip", "skip")))
      .child(Input.new(this.note).h(30).px(8).rounded(6).border_1()
        .border_color(this.noteFocused ? t.accent : status === "fail" && !(c.note ?? "").trim() ? t.ansi1 : t.input)
        .bg(t.background).text_size(12.5).text_color(t.foreground));
  }

  footerBar(t) {
    const submit = h_flex().id("qa-submit").h(30).px(14).items_center().rounded(6).bg(t.solid).text_color(t.solid_foreground)
      .text_size(12.5).font_semibold().cursor_pointer().hover((s) => s.opacity(0.88))
      .on_click((_e, cx) => this.submit(cx)).child("Submit results");
    const note = this.footer
      ? div().flex_1().min_w(0).text_size(12).text_color(this.footer.error ? t.ansi1 : t.muted).child(this.footer.text)
      : div().flex_1().min_w(0).text_size(11.5).text_color(t.dim).child("j/k move · p/f/s mark · n note · Esc list · Shift+Enter submit");
    return h_flex().px(14).py(10).gap(12).items_center().border_t_1().border_color(t.border).child(submit).child(note);
  }
}
