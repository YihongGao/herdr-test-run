import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView, ScrollHandle } from "gpui-base";
import { props, theme, readTextFile, writeTextFile, watchFolder, hc, checking, nextCommand, terminals, shared, setShared } from "herdr";
import {
  parseCaseFile, applyEdits, saveEdits, summarize, groupCases, statusOf,
  failedWithoutNote, submitMessage, nextPending, openingPage,
} from "./caseFile.js";
import { EXAMPLE } from "./example.js";
import { LANGS, LANG_LABELS, resolveLang, tr } from "./strings.js";

const MARKS = { pass: "✓", fail: "✗", skip: "–", pending: "○" };
const KEY_TO_STATUS = { p: "pass", f: "fail", s: "skip" };
const NOTE_SAVE_DELAY_MS = 600;
const BUSY = new Set(["working", "blocked"]);
const LANG_KEY = "checklist.lang";
const OVERVIEW = null;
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
    this.page = OVERVIEW;
    this.cursor = null;
    this.opened = false;
    this.footer = null;
    this.queued = null;
    this.sending = false;
    this.saving = false;
    this.saveAgain = false;
    this.noteSeq = 0;
    this.noteFocused = false;
    this.rowIndex = new Map();
    this.handle = cx.focus_handle();
    this.tabScroll = ScrollHandle.new();
    this.tabReveals = [];
    this.bodyScroll = ScrollHandle.new();
    this.notes = Object.fromEntries(LANGS.map((lang) => [lang, this.makeNote(lang)]));

    if (checking()) {
      this.doc = EXAMPLE;
      this.file = "/example.json";
      this.open("C2");
      this.tabReveals = [];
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
    state.on("submit", (_e, cx) => { this.leaveNote(); this.advanceFrom(this.page); cx.notify(); });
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
        this.keepPageValid();
      } else {
        this.problem = this.doc ? { key: "lastGood", vars: { error: parsed.error } } : { raw: parsed.error };
      }
    }
    cx.notify();
  }

  view() {
    return this.doc ? applyEdits(this.doc, this.edits) : null;
  }

  // Cases in the order the overview lists them: grouped, groups in order of first appearance.
  ordered() {
    return groupCases(this.view()).flatMap((g) => g.cases);
  }

  findCase(id) {
    return this.view()?.cases.find((c) => c.id === id);
  }

  keepPageValid() {
    const cases = this.ordered();
    if (!this.opened) {
      this.opened = true;
      this.open(openingPage(cases));
    } else if (this.page !== OVERVIEW && !cases.some((c) => c.id === this.page)) {
      this.open(OVERVIEW);
    }
    if (!cases.some((c) => c.id === this.cursor)) this.cursor = cases[0]?.id ?? null;
  }

  open(id) {
    this.page = id;
    if (id !== OVERVIEW) {
      this.cursor = id;
      this.setNoteValue(this.findCase(id)?.note ?? "");
    }
    this.revealTab(id);
    this.bodyScroll.scroll_to_item(0);
  }

  // Show the open case's tab with a neighbour on each side, so the strip shows there is more to either side.
  // scroll_to_item takes one request per layout, so render hands them over one frame at a time; the tab itself goes last.
  revealTab(id) {
    const cases = this.ordered();
    const i = cases.findIndex((c) => c.id === id);
    this.tabReveals = i < 0 ? [] : [Math.max(0, i - 1), Math.min(cases.length - 1, i + 1), i];
  }

  stepTabReveal(cx) {
    if (!this.tabReveals.length) return;
    this.tabScroll.scroll_to_item(this.tabReveals.shift());
    if (this.tabReveals.length) cx.timer.after(16, (cx) => cx.notify());
  }

  // Overview first, then every case: the order of the tab strip and of ←/→.
  step(delta) {
    const pages = [OVERVIEW, ...this.ordered().map((c) => c.id)];
    const i = pages.indexOf(this.page);
    this.open(pages[Math.min(pages.length - 1, Math.max(0, i + delta))]);
  }

  moveCursor(delta) {
    const ids = this.ordered().map((c) => c.id);
    const i = ids.indexOf(this.cursor);
    this.cursor = ids[Math.min(ids.length - 1, Math.max(0, i + delta))] ?? null;
    const row = this.rowIndex.get(this.cursor);
    if (row !== undefined) this.bodyScroll.scroll_to_item(row);
  }

  advanceFrom(id) {
    this.open(nextPending(this.ordered(), id)?.id ?? OVERVIEW);
  }

  leaveNote() {
    this.note.blur();
    this.handle.focus();
  }

  edit(id, change, cx) {
    this.edits.set(id, { ...(this.edits.get(id) ?? {}), ...change });
    this.footer = this.queued ? { key: "changedAfterSubmit" } : null;
    this.queued = null;
    this.save(cx);
  }

  mark(status, cx) {
    const c = this.findCase(this.page);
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
    this.open(last.id);
  }

  onNoteChange(cx) {
    if (this.page === OVERVIEW) return;
    const id = this.page;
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
      this.open(missing[0].id);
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
    const key = e.keystroke;
    const onOverview = this.page === OVERVIEW;
    if (key === "shift-enter") this.submit(cx);
    else if (key === "left") this.step(-1);
    else if (key === "right") this.step(1);
    else if (key === "g") this.open(OVERVIEW);
    else if (key === "u") this.undoLast(cx);
    else if (onOverview && (key === "j" || key === "down")) this.moveCursor(1);
    else if (onOverview && (key === "k" || key === "up")) this.moveCursor(-1);
    else if (onOverview && key === "enter" && this.cursor) this.open(this.cursor);
    else if (!onOverview && (key === "j" || key === "down")) this.step(1);
    else if (!onOverview && (key === "k" || key === "up")) this.step(-1);
    else if (!onOverview && KEY_TO_STATUS[key]) this.mark(KEY_TO_STATUS[key], cx);
    else if (!onOverview && key === "n") this.note.focus();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(cx) {
    this.flushQueue(cx);
    this.stepTabReveal(cx);
    const t = theme();
    const view = this.view();
    const root = v_flex().id("qa-root").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13);
    if (!view) return root.p(16).child(this.banner(t, this.problem ? this.message(this.problem) : this.t("loading")));
    const s = summarize(view);
    const ordered = this.ordered();
    const current = this.page === OVERVIEW ? null : ordered.find((c) => c.id === this.page);
    return root
      .child(this.header(t, view))
      .child(this.tabStrip(t, ordered))
      .when(Boolean(this.problem), (el) => el.child(div().px(14).pt(8).child(this.banner(t, this.message(this.problem)))))
      .child(current ? this.casePage(t, current, ordered) : this.overview(t, view, s))
      .child(this.footerBar(t, s, Boolean(current)));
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

  // The chip sits on the second line so a narrow pane still shows the title.
  header(t, view) {
    const env = typeof view.env === "string" ? view.env : "";
    return v_flex().px(14).pt(12).pb(8).gap(4)
      .child(h_flex().gap(10).items_center().min_w(0)
        .child(div().flex_1().min_w(0).text_size(15).font_semibold().truncate().child(view.title))
        .child(this.langSwitch(t)))
      .child(h_flex().gap(10).items_center().min_w(0)
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.muted).truncate().child(env))
        .child(this.focusChip(t)));
  }

  markColor(t, status) {
    return { pass: t.ansi2, fail: t.ansi1, skip: t.muted, pending: t.foreground }[status];
  }

  statusIcon(t, status) {
    if (status === "pending") return div().size(9).flex_none().rounded(5).border_1().border_color(t.muted);
    return svg(`mods/checklist/icons/${status}.svg`).size(12).flex_none().text_color(this.markColor(t, status));
  }

  tab(t, id, icon, label) {
    const on = this.page === id;
    return v_flex().id(`tab-${id ?? "overview"}`).flex_none().h_full().cursor_pointer()
      .on_click((_e, cx) => { this.open(id); this.handle.focus(); cx.notify(); })
      .child(h_flex().flex_1().px(8).gap(5).items_center().text_size(12.5)
        .text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_semibold())
        .hover((s) => s.text_color(t.foreground))
        .child(icon)
        .child(label))
      .child(div().h(2).mx(4).rounded(1).when(on, (el) => el.bg(t.accent)));
  }

  tabStrip(t, ordered) {
    const overview = this.tab(t, OVERVIEW,
      svg("mods/checklist/icons/list.svg").size(13).flex_none().text_color(this.page === OVERVIEW ? t.accent : t.muted),
      this.t("overview"));
    const divider = div().flex_none().w(1).h(14).mx(4).bg(t.border);
    const cases = ordered.map((c) => this.tab(t, c.id, this.statusIcon(t, statusOf(c)), c.id));
    return h_flex().flex_none().h(36).px(8).items_center().border_b_1().border_color(t.border)
      .child(overview)
      .child(divider)
      .child(h_flex().id("qa-tabs").flex_1().min_w(0).h_full().items_center().overflow_x_scrollbar().track_scroll(this.tabScroll)
        .children(cases));
  }

  progressBar(t, s) {
    const segments = [[s.pass, t.ansi2], [s.fail, t.ansi1], [s.skip, t.muted], [s.pending, t.border]]
      .filter(([n]) => n > 0)
      .map(([n, color], i) => div().id(`progress-${i}`).h_full().flex_grow(n).bg(color));
    return h_flex().h(4).w_full().gap(2).rounded(2).overflow_hidden().children(segments);
  }

  block(t, label, labelColor, body, style) {
    return style(v_flex().gap(4).px(10).py(8).rounded(6))
      .child(div().text_size(11.5).font_semibold().text_color(labelColor).child(label))
      .child(body);
  }

  overview(t, view, s) {
    const rows = [];
    this.rowIndex = new Map();
    if (typeof view.context === "string" && view.context.trim()) {
      rows.push(this.block(t, this.t("aboutRun"), t.accent, TextView.markdown("run-context", view.context).text_size(12.5),
        (el) => el.bg(t.accent + "14")));
    }
    rows.push(v_flex().gap(6).pt(4)
      .child(this.progressBar(t, s))
      .child(h_flex().gap(6).text_size(12)
        .child(div().text_color(t.muted).child(this.t("tested", { done: s.total - s.pending, total: s.total })))
        .when(s.fail > 0, (el) => el.child(div().text_color(t.ansi1).font_medium().child(this.t("failedCount", { n: s.fail }))))));
    for (const g of groupCases(view)) {
      if (g.name) rows.push(div().id(`group-${rows.length}`).pt(6).text_size(12).font_semibold().text_color(t.muted).child(g.name));
      for (const c of g.cases) {
        this.rowIndex.set(c.id, rows.length);
        rows.push(this.caseRow(t, c, c.id === this.cursor));
      }
    }
    return v_flex().id("qa-body").flex_1().min_h(0).px(12).py(10).gap(6).overflow_y_scrollbar().track_scroll(this.bodyScroll).children(rows);
  }

  selectionBorder(t) {
    return this.handle.is_focused() || this.noteFocused ? t.accent : t.input;
  }

  titleLine(t, c) {
    const status = statusOf(c);
    return h_flex().gap(8).items_start().min_w(0)
      .child(div().w(14).flex_none().font_semibold().text_color(this.markColor(t, status)).child(MARKS[status]))
      .child(div().flex_none().text_color(t.muted).child(c.id))
      .child(div().flex_1().min_w(0).truncate().text_color(status === "pending" ? t.foreground : t.muted).child(c.title));
  }

  failNote(t, c) {
    const note = (c.note ?? "").trim();
    return note
      ? div().pl(22).text_size(12).text_color(t.muted).truncate().child(note.split("\n")[0])
      : div().pl(22).text_size(12).text_color(t.ansi1).child(this.t("needsNote"));
  }

  caseRow(t, c, highlighted) {
    return v_flex().id(`case-${c.id}`).gap(2).px(10).py(6).rounded(6).border_1().border_color(highlighted ? this.selectionBorder(t) : t.border)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.open(c.id); this.handle.focus(); cx.notify(); })
      .child(this.titleLine(t, c))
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
        if (this.mark(value, cx) !== "fail") this.handle.focus();
      })
      .child(svg(`mods/checklist/icons/${value}.svg`).size(14).flex_none().text_color(on ? t.background : color))
      .child(this.t(value));
  }

  casePage(t, c, ordered) {
    const status = statusOf(c);
    const noteMissing = status === "fail" && !(c.note ?? "").trim();
    const where = [c.group, this.t("position", { n: ordered.indexOf(c) + 1, total: ordered.length })].filter(Boolean).join(" · ");
    const text = (v) => typeof v === "string" && v.trim() !== "";
    return v_flex().id("qa-body").flex_1().min_h(0).px(14).py(12).gap(12).overflow_y_scrollbar().track_scroll(this.bodyScroll)
      .child(v_flex().gap(2)
        .child(div().text_size(12).text_color(t.muted).child(where))
        .child(h_flex().gap(8).items_start().min_w(0)
          .child(div().flex_none().text_size(16).font_semibold().text_color(this.markColor(t, status)).child(MARKS[status]))
          .child(div().flex_none().text_size(16).font_semibold().text_color(t.muted).child(c.id))
          .child(div().flex_1().min_w(0).text_size(16).font_semibold().child(c.title))))
      .when(text(c.purpose), (el) => el.child(this.block(t, this.t("purpose"), t.accent,
        TextView.markdown(`purpose-${c.id}`, c.purpose ?? "").text_size(12.5), (b) => b.border_1().border_color(t.accent + "60"))))
      .when(text(c.preconditions), (el) => el.child(this.block(t, this.t("beforeYouStart"), t.muted,
        TextView.markdown(`pre-${c.id}`, c.preconditions ?? "").text_size(12.5), (b) => b.bg(t.raised))))
      .when(c.steps.length > 0, (el) => el.child(this.stepList(t, c)))
      .child(h_flex().gap(8).flex_wrap()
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

  navButton(t, id, label, delta) {
    return h_flex().id(id).flex_none().h(30).px(10).items_center().rounded(6).text_size(12).border_1().border_color(t.input)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.step(delta); this.handle.focus(); cx.notify(); })
      .child(label);
  }

  footerBar(t, s, onCase) {
    const ready = s.pending === 0;
    const submit = h_flex().id("qa-submit").flex_none().h(30).px(14).items_center().rounded(6).text_size(12.5).font_semibold()
      .bg(ready ? t.solid : t.raised).text_color(ready ? t.solid_foreground : t.foreground).border_1().border_color(ready ? t.solid : t.input)
      .cursor_pointer().hover((st) => st.opacity(0.88))
      .on_click((_e, cx) => this.submit(cx)).child(this.t("submit"));
    const hint = this.t(ready ? "allMarked" : onCase ? "caseHints" : "indexHints");
    return v_flex().px(14).pt(10).pb(8).gap(6).border_t_1().border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .when(onCase, (el) => el
          .child(this.navButton(t, "qa-previous", `← ${this.t("previous")}`, -1))
          .child(this.navButton(t, "qa-next", `${this.t("next")} →`, 1)))
        .child(div().flex_1().min_w(0).when(Boolean(this.footer), (el) => el.child(this.footerMessage(t))))
        .child(submit))
      .child(div().text_size(11.5).text_color(ready ? t.foreground : t.muted).whitespace_normal().child(hint));
  }
}
