export const LANGS = ["en", "zh-TW"];
export const LANG_LABELS = { en: "EN", "zh-TW": "中文" };

const STRINGS = {
  en: {
    noFile: 'No case file. Open this pane with props { "file": "/absolute/path.json" }.',
    cannotWatch: "Cannot watch {dir}: {error}",
    notFound: "Case file not found: {file}",
    lastGood: "{error} Showing the last good version.",
    loading: "Loading…",
    changedAfterSubmit: "Changed after submitting, so the queued notification was cancelled. Submit again when done.",
    missingNotes: "Add a note to every failed case first: {ids}",
    saving: "Saving…",
    noAgent: "Saved. No agent to notify: tell your agent the results are in the file.",
    queued: "Saved. Will notify {agent} when it is ready; keep this pane open.",
    sending: "Sending to {agent}…",
    sent: "Sent to {agent}",
    notNotified: "Results are saved, but {agent} was not notified ({detail}). Ask your agent to read the file.",
    cancelled: "Notification cancelled. Results are saved in the file.",
    chipNote: "Writing note · Esc to finish",
    chipOn: "Shortcuts on",
    chipOff: "Shortcuts off · click to use",
    tested: "{done} of {total} tested",
    failedCount: "· {n} failed",
    needsNote: "Needs a note",
    do: "DO",
    expect: "EXPECT",
    pass: "Pass",
    fail: "Fail",
    skip: "Skip",
    beforeYouStart: "Before you start",
    noteRequired: "What went wrong? A failed case needs a note.",
    notePlaceholder: "Add a note",
    cancel: "Cancel",
    submit: "Submit results",
    allMarked: "All cases marked · Shift+Enter to submit",
    indexHints: "Shift+Enter submit · j/k move · Enter open · ←/→ switch tab",
    caseHints: "Shift+Enter submit · p/f/s mark (again to clear) · j/k previous/next · g overview · n note · u undo",
    overview: "Overview",
    aboutRun: "About this run",
    purpose: "Purpose",
    position: "{n} / {total}",
    previous: "Previous",
    next: "Next",
  },
  "zh-TW": {
    noFile: '沒有個案檔。開這個 pane 時要帶 props { "file": "/絕對路徑.json" }。',
    cannotWatch: "無法監看 {dir}：{error}",
    notFound: "找不到個案檔：{file}",
    lastGood: "{error} 目前顯示最後一份正確的內容。",
    loading: "載入中…",
    changedAfterSubmit: "送出後又改了結果，排隊中的通知已取消。改完後請再送出一次。",
    missingNotes: "每個不通過的個案都要先寫備註：{ids}",
    saving: "存檔中…",
    noAgent: "已存檔。沒有可以通知的 agent，請告訴你的 agent 結果在檔案裡。",
    queued: "已存檔。{agent} 忙完後會自動通知，請先不要關掉這個 pane。",
    sending: "正在通知 {agent}…",
    sent: "已通知 {agent}",
    notNotified: "結果已存檔，但沒能通知 {agent}（{detail}）。請直接請 agent 讀檔。",
    cancelled: "已取消通知，結果仍存在檔案裡。",
    chipNote: "正在寫備註 · Esc 結束",
    chipOn: "快捷鍵已啟用",
    chipOff: "快捷鍵未啟用 · 點一下開始",
    tested: "已測 {done}/{total}",
    failedCount: "· {n} 個不通過",
    needsNote: "需要備註",
    do: "操作",
    expect: "預期",
    pass: "通過",
    fail: "不通過",
    skip: "略過",
    beforeYouStart: "開始前",
    noteRequired: "哪裡不對？不通過的個案需要備註。",
    notePlaceholder: "寫備註",
    cancel: "取消",
    submit: "送出結果",
    allMarked: "全部標完了 · Shift+Enter 送出",
    indexHints: "Shift+Enter 送出 · j/k 移動 · Enter 打開 · ←/→ 換頁籤",
    caseHints: "Shift+Enter 送出 · p/f/s 標記（再按一次取消）· j/k 上一個／下一個 · g 回目錄 · n 備註 · u 復原",
    overview: "目錄",
    aboutRun: "本輪說明",
    purpose: "目的",
    position: "{n} / {total}",
    previous: "上一個",
    next: "下一個",
  },
};

export function resolveLang(...candidates) {
  return candidates.find((c) => LANGS.includes(c)) ?? "en";
}

export function keysOf(lang) {
  return Object.keys(STRINGS[lang]);
}

export function tr(lang, key, vars = {}) {
  const template = STRINGS[lang]?.[key] ?? STRINGS.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
}
