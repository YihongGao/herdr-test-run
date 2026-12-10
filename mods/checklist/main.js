import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView, ScrollHandle } from "gpui-base";
import { props, theme, readTextFile, writeTextFile, watchFolder, hc, checking, nextCommand, terminals, shared, setShared } from "herdr";
import {
  parseCaseFile, applyEdits, saveEdits, summarize, groupCases, statusOf,
  failedWithoutNote, submitMessage, nextPending,
} from "./caseFile.js";
import { EXAMPLE } from "./example.js";
import { LANGS, LANG_LABELS, resolveLang, tr } from "./strings.js";

const MARKS = { pass: "✓", fail: "✗", skip: "–", pending: "○" };
const KEY_TO_STATUS = { p: "pass", f: "fail", s: "skip" };
const NOTE_SAVE_DELAY_MS = 600;
const BUSY = new Set(["working", "blocked"]);
const LANG_KEY = "checklist.lang";
const io = { read: (path) => readTextFile(path), write: (path, text, expected) => writeTextFile(path, text, expected) };

export default class Checklist extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.file = typeof p.file === "string" ? p.file : null;
    this.agentProp = typeof p.agent === "string" ? p.agent : null;
    this.langProp = p.lang;
    this.doc = null;
    this.problem = null;
    this.edits = new Map();
    this.undo = [];
    this.selected = null;
    this.collapsed = false;
    this.footer = null;
    this.queued = null;
    this.sending = false;
    this.saving = false;
    this.saveAgain = false;
    this.noteSeq = 0;
    this.noteFocused = false;
    this.rowIndex = new Map();
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.notes = Object.fromEntries(LANGS.map((lang) => [lang, this.makeNote(lang)]));

    if (checking()) {
      this.doc = EXAMPLE;
      this.file = "/example.json";
      this.select("C2");
      return;
    }
    if (!this.file) {
      this.problem = { key: "noFile" };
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

  lang() {
    return resolveLang(shared(LANG_KEY), this.langProp);
  }

  t(key, vars) {
    return tr(this.lang(), key, vars);
  }

  get note() {
    return this.notes[this.lang()];
  }

  // One input per language, because the placeholder is fixed at creation and render may not create state.
  makeNote(lang) {
    const state = InputState.new({ placeholder: tr(lang, "notePlaceholder") });
    state.on("change", (_e, cx) => {
      if (this.syncingNotes) return;
      this.setNoteValue(state.value());
      this.onNoteChange(cx);
    });
    state.on("submit", (_e, cx) => { this.leaveNote(); this.advanceFrom(this.selected); cx.notify(); });
    state.on("focus", (_e, cx) => { this.noteFocused = true; cx.notify(); });
    state.on("blur", (_e, cx) => { this.noteFocused = false; cx.notify(); });
    return state;
  }

  setNoteValue(value) {
    this.syncingNotes = true;
    for (const state of Object.values(this.notes)) if (state.value() !== value) state.set_value(value);
    this.syncingNotes = false;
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
        try { changed = await this.watcher; } catch (e) { this.problem = { key: "cannotWatch", vars: { dir, error: String(e) } }; cx.notify(); return; }
        if (changed.some((p) => p === this.file || p === dir)) await this.reload(cx);
      }
    });
  }

  async reload(cx) {
    const text = await readTextFile(this.file);
    if (text === null) {
      this.problem = { key: "notFound", vars: { file: this.file } };
    } else {
      const parsed = parseCaseFile(text);
      if (parsed.ok) {
        this.doc = parsed.doc;
        this.problem = null;
        this.keepSelectionValid();
      } else {
        this.problem = this.doc ? { key: "lastGood", vars: { error: parsed.error } } : { raw: parsed.error };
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
    this.setNoteValue(c?.note ?? "");
    const index = this.rowIndex.get(id);
    if (index !== undefined) this.scroll.scroll_to_item(index);
  }

  advanceFrom(id) {
    const next = nextPending(this.view().cases, id);
    if (next) this.select(next.id);
  }

  leaveNote() {
    this.note.blur();
    this.handle.focus();
  }

  move(delta) {
    const cases = this.view().cases;
    const i = cases.findIndex((c) => c.id === this.selected);
    const next = cases[Math.min(cases.length - 1, Math.max(0, i + delta))];
    if (next) this.select(next.id);
  }

  edit(id, change, cx) {
    this.edits.set(id, { ...(this.edits.get(id) ?? {}), ...change });
    this.footer = this.queued ? { key: "changedAfterSubmit" } : null;
    this.queued = null;
    this.save(cx);
  }

  mark(status, cx) {
    const c = this.view().cases.find((x) => x.id === this.selected);
    if (!c) return null;
    const previous = statusOf(c);
    const next = previous === status ? "pending" : status;
    this.undo.push({ id: c.id, status: previous });
    this.edit(c.id, { status: next }, cx);
    if (next === "fail") this.note.focus();
    else if (next !== "pending") this.advanceFrom(c.id);
    cx.notify();
    return next;
  }

  undoLast(cx) {
    const last = this.undo.pop();
    if (!last) return;
    this.edit(last.id, { status: last.status }, cx);
    this.select(last.id);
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
          this.footer = { error: true, raw: result.error };
        }
      } while (result.ok && this.saveAgain);
      this.saving = false;
      cx.notify();
      resolve(result);
    }));
  }

  agent() {
    return this.agentProp ?? (typeof this.doc?.agent === "string" ? this.doc.agent : null);
  }

  agentStatus(agent) {
    return terminals().find((t) => t.address === agent)?.status ?? null;
  }

  submit(cx) {
    const view = this.view();
    if (!view) return;
    const missing = failedWithoutNote(view);
    if (missing.length) {
      this.footer = { error: true, key: "missingNotes", vars: { ids: missing.map((c) => c.id).join(", ") } };
      this.select(missing[0].id);
      this.note.focus();
      cx.notify();
      return;
    }
    const previousSubmit = view.submittedAt;
    this.footer = { key: "saving" };
    this.queued = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const saved = await this.save(cx, new Date().toISOString());
      if (!saved?.ok) return;
      const agent = this.agent();
      const message = submitMessage(this.file, { ...this.doc, submittedAt: previousSubmit });
      if (!agent) {
        this.footer = { key: "noAgent" };
      } else if (BUSY.has(this.agentStatus(agent))) {
        this.queued = { agent, message };
        this.footer = { key: "queued", vars: { agent } };
      } else {
        await this.send(agent, message, cx);
      }
      cx.notify();
    });
  }

  async send(agent, message, cx) {
    this.footer = { key: "sending", vars: { agent } };
    cx.notify();
    const r = await hc(["send", agent, "--json", message]);
    if (r.code === 0) { this.footer = { ok: true, key: "sent", vars: { agent } }; return; }
    let detail = (r.stderr || r.stdout).trim();
    try { detail = JSON.parse(r.stdout || r.stderr).error?.message ?? detail; } catch {}
    this.footer = { error: true, key: "notNotified", vars: { agent, detail } };
  }

  flushQueue(cx) {
    if (!this.queued || this.sending || BUSY.has(this.agentStatus(this.queued.agent))) return;
    const { agent, message } = this.queued;
    this.queued = null;
    this.sending = true;
    cx.spawn(async (cx) => {
      await this.send(agent, message, cx);
      this.sending = false;
      cx.notify();
    });
  }

  cancelQueue(cx) {
    this.queued = null;
    this.footer = { key: "cancelled" };
    cx.notify();
  }

  onKey(e, cx) {
    if (this.noteFocused) {
      if (e.key === "escape") { this.leaveNote(); cx.stop_propagation(); cx.notify(); }
      return;
    }
    if (!this.doc) return;
    const k = e.keystroke;
    if (k === "shift-enter") this.submit(cx);
    else if (k === "j" || k === "down") this.move(1);
    else if (k === "k" || k === "up") this.move(-1);
    else if (k === "enter") this.collapsed = !this.collapsed;
    else if (KEY_TO_STATUS[k]) this.mark(KEY_TO_STATUS[k], cx);
    else if (k === "u") this.undoLast(cx);
    else if (k === "n") this.note.focus();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(cx) {
    this.flushQueue(cx);
    const t = theme();
    const view = this.view();
    const root = v_flex().id("qa-root").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))      .size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13);
    if (!view) return root.p(16).child(this.banner(t, this.problem ? this.message(this.problem) : this.t("loading")));
    const s = summarize(view);
    return root
      .child(this.header(t, view, s))
      .when(Boolean(this.problem), (el) => el.child(div().px(14).pb(8).child(this.banner(t, this.message(this.problem)))))
      .child(this.list(t, view))
      .child(this.footerBar(t, s, cx));
  }

  message(m) {
    return m.raw ?? this.t(m.key, m.vars);
  }

  banner(t, text) {
    return div().p(10).rounded(6).border_1().border_color(t.ansi1).text_color(t.foreground).text_size(12).child(text);
  }

  focusChip(t) {
    const [key, color] = this.noteFocused ? ["chipNote", t.accent]
      : this.handle.is_focused() ? ["chipOn", t.accent]
      : ["chipOff", t.muted];
    return h_flex().flex_none().gap(5).items_center().text_size(11.5).text_color(t.muted)
      .child(div().size(6).rounded(3).bg(color))
      .child(this.t(key));
  }

  langSwitch(t) {
    const current = this.lang();
    return h_flex().flex_none().p(2).gap(2).rounded(5).bg(t.raised).text_size(11)
      .children(LANGS.map((lang) => div().id(`lang-${lang}`).px(6).py(1).rounded(4).cursor_pointer()
        .when(lang === current, (el) => el.bg(t.background).text_color(t.foreground).font_semibold())
        .when(lang !== current, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
        .on_click((_e, cx) => { setShared(LANG_KEY, lang); cx.notify(); })
        .child(LANG_LABELS[lang])));
  }

  progressBar(t, s) {
    const segments = [[s.pass, t.ansi2], [s.fail, t.ansi1], [s.skip, t.muted], [s.pending, t.border]]
      .filter(([n]) => n > 0)
      .map(([n, color], i) => div().id(`progress-${i}`).h_full().flex_grow(n).bg(color));
    return h_flex().h(4).w_full().gap(2).rounded(2).overflow_hidden().children(segments);
  }

  header(t, view, s) {
    return v_flex().px(14).pt(12).pb(10).gap(6).border_b_1().border_color(t.border)
      .child(h_flex().gap(10).items_center().min_w(0)
        .child(div().flex_1().min_w(0).text_size(15).font_semibold().truncate().child(view.title))
        .child(this.focusChip(t))
        .child(this.langSwitch(t)))
      .when(typeof view.env === "string" && view.env !== "", (el) => el.child(div().text_size(12).text_color(t.muted).truncate().child(view.env)))
      .child(this.progressBar(t, s))
      .child(h_flex().gap(6).text_size(12)
        .child(div().text_color(t.muted).child(this.t("tested", { done: s.total - s.pending, total: s.total })))
        .when(s.fail > 0, (el) => el.child(div().text_color(t.ansi1).font_medium().child(this.t("failedCount", { n: s.fail })))));
  }

  list(t, view) {
    const rows = [];
    this.rowIndex = new Map();
    for (const g of groupCases(view)) {
      if (g.name) rows.push(div().id(`group-${rows.length}`).pt(10).pb(4).text_size(12).font_semibold().text_color(t.muted).child(g.name));
      for (const c of g.cases) {
        this.rowIndex.set(c.id, rows.length);
        rows.push(c.id === this.selected && !this.collapsed ? this.openCase(t, c) : this.caseRow(t, c, c.id === this.selected));
      }
    }
    return v_flex().id("qa-list").flex_1().min_h(0).px(12).pb(8).gap(6).overflow_y_scrollbar().track_scroll(this.scroll).children(rows);
  }

  markColor(t, status) {
    return { pass: t.ansi2, fail: t.ansi1, skip: t.muted, pending: t.foreground }[status];
  }

  selectionBorder(t) {
    return this.handle.is_focused() || this.noteFocused ? t.accent : t.input;
  }

  titleLine(t, c, wrap) {
    const status = statusOf(c);
    const title = div().flex_1().min_w(0).text_color(status === "pending" || wrap ? t.foreground : t.muted).child(c.title);
    return h_flex().gap(8).items_start().min_w(0)
      .child(div().w(14).flex_none().font_semibold().text_color(this.markColor(t, status)).child(MARKS[status]))
      .child(div().flex_none().text_color(t.muted).child(c.id))
      .child(wrap ? title : title.truncate());
  }

  failNote(t, c) {
    const note = (c.note ?? "").trim();
    return note
      ? div().pl(22).text_size(12).text_color(t.muted).truncate().child(note.split("\n")[0])
      : div().pl(22).text_size(12).text_color(t.ansi1).child(this.t("needsNote"));
  }

  caseRow(t, c, selected) {
    return v_flex().id(`case-${c.id}`).gap(2).px(10).py(6).rounded(6).border_1().border_color(selected ? this.selectionBorder(t) : t.border)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.select(c.id); this.handle.focus(); cx.notify(); })
      .child(this.titleLine(t, c, false))
      .when(statusOf(c) === "fail", (el) => el.child(this.failNote(t, c)));
  }

  stepPart(t, id, label, labelColor, text) {
    return h_flex().gap(8).items_start().min_w(0)
      .child(div().w(46).flex_none().pt(1).text_size(10.5).font_semibold().text_color(labelColor).child(label))
      .child(div().flex_1().min_w(0).child(TextView.markdown(id, text).text_size(12.5)));
  }

  stepList(t, c) {
    return v_flex().gap(8).children(c.steps.map((s, i) => h_flex().id(`step-${c.id}-${i}`).gap(8).items_start()
      .child(div().w(18).h(18).flex_none().rounded(9).bg(t.raised).text_size(11).font_semibold().text_color(t.muted)
        .flex().items_center().justify_center().child(String(i + 1)))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(div().px(6).child(this.stepPart(t, `step-${c.id}-${i}-action`, this.t("do"), t.muted, s.action)))
        .child(div().px(6).py(4).rounded(4).bg(t.accent + "14")
          .child(this.stepPart(t, `step-${c.id}-${i}-expected`, this.t("expect"), t.accent, s.expected))))));
  }

  markButton(t, c, value) {
    const on = statusOf(c) === value;
    const color = this.markColor(t, value);
    return h_flex().id(`${value}-${c.id}`).h(28).pl(10).pr(14).gap(6).items_center().rounded(6).border_1()
      .border_color(on ? color : color + "80").bg(on ? color : color + "14").text_size(12)
      .when(on, (el) => el.font_semibold()).when(!on, (el) => el.font_medium())
      .text_color(on ? t.background : color).cursor_pointer().hover((s) => s.opacity(0.85))
      .on_click((_e, cx) => {
        this.select(c.id);
        if (this.mark(value, cx) !== "fail") this.handle.focus();
      })
      .child(svg(`mods/checklist/icons/${value}.svg`).size(14).flex_none().text_color(on ? t.background : color))
      .child(this.t(value));
  }

  openCase(t, c) {
    const status = statusOf(c);
    const noteMissing = status === "fail" && !(c.note ?? "").trim();
    return v_flex().id(`case-${c.id}`).p(10).gap(10).rounded(6).border_1().border_color(this.selectionBorder(t)).bg(t.surface)
      .child(div().id(`case-title-${c.id}`).cursor_pointer().on_click((_e, cx) => { this.collapsed = true; cx.notify(); }).child(this.titleLine(t, c, true)))
      .when(typeof c.preconditions === "string" && c.preconditions !== "", (el) => el.child(
        v_flex().gap(2).child(div().text_size(12).text_color(t.muted).child(this.t("beforeYouStart")))
          .child(TextView.markdown(`pre-${c.id}`, c.preconditions).text_size(12.5))))
      .when(c.steps.length > 0, (el) => el.child(this.stepList(t, c)))
      .child(h_flex().gap(8)
        .child(this.markButton(t, c, "pass"))
        .child(this.markButton(t, c, "fail"))
        .child(this.markButton(t, c, "skip")))
      .child(v_flex().gap(4)
        .when(noteMissing, (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.t("noteRequired"))))
        .child(Input.new(this.note).h(30).px(8).rounded(6).border_1()
          .border_color(this.noteFocused ? t.accent : noteMissing ? t.ansi1 : t.input)
          .bg(t.background).text_size(12.5).text_color(t.foreground)));
  }

  footerMessage(t) {
    const f = this.footer;
    const color = f.error ? t.ansi1 : t.muted;
    return h_flex().gap(6).min_w(0).text_size(12)
      .when(Boolean(f.ok), (el) => el.child(div().flex_none().text_color(t.ansi2).font_semibold().child("✓")))
      .child(div().flex_1().min_w(0).text_color(color).child(this.message(f)))
      .when(Boolean(this.queued), (el) => el.child(div().id("qa-cancel-queue").flex_none().text_color(t.accent).cursor_pointer()
        .on_click((_e, cx) => this.cancelQueue(cx)).child(this.t("cancel"))));
  }

  footerBar(t, s) {
    const ready = s.pending === 0;
    const submit = h_flex().id("qa-submit").flex_none().h(30).px(14).items_center().rounded(6).text_size(12.5).font_semibold()
      .bg(ready ? t.solid : t.raised).text_color(ready ? t.solid_foreground : t.foreground).border_1().border_color(ready ? t.solid : t.input)
      .cursor_pointer().hover((st) => st.opacity(0.88))
      .on_click((_e, cx) => this.submit(cx)).child(this.t("submit"));
    const hint = this.t(ready ? "allMarked" : "hints");
    return h_flex().px(14).py(10).gap(12).items_center().border_t_1().border_color(t.border)
      .child(submit)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .when(Boolean(this.footer), (el) => el.child(this.footerMessage(t)))
        .child(div().text_size(11.5).text_color(ready ? t.foreground : t.muted).truncate().child(hint)));
  }
}
