# Test Run

A manual test run that sits in a pane next to your agent. The agent writes the test cases to a JSON file and opens the pane; you work through one case at a time, mark each Pass, Fail or Skip, note what went wrong, and press Submit. The results go back into the same file and the agent gets a one-line message telling it to read them.

![Test Run](preview.png)

This file is the brief: enough to build Test Run from an empty folder. The files next to it are one build of it. If they don't work on your Herdr, or you want it different, build it again from here.

## What you see

A pane, opened by the agent beside its own terminal, in four bands top to bottom. All colors come from `theme()`; the default text is 13px in the theme's `foreground` on `background`.

- **Header**, 14px side padding, 12px top, 8px bottom, two lines:
  - The run's `title`, 15px semibold, cut with an ellipsis; on the right a language switch, `EN` and `中文` as an 11px segmented control on `raised`, the current one on `background` in semibold.
  - The run's `env` (any text, such as "alpha · local browser"), 12px `muted`; on the right a focus chip: a 6px dot and 11.5px `muted` text, "Shortcuts on" (dot `accent`), "Shortcuts off · click to use" (dot `muted`) or "Writing note · Esc to finish" (dot `accent`).
- **Tab strip**, 36px high, `border` line below. On the left, pinned, an "Overview" tab with a 13px list icon (`accent` when it is the open page). Then a 1×14px `border` divider and one tab per case, which scrolls sideways. A case tab shows its status icon and its id only: a 9px hollow `muted` circle for untested, or a 12px icon for pass (`ansi2`), fail (`ansi1`) and skip (`muted`). Under a marked case's tab runs a 3px line, inset 4px, in its status color: `ansi2` pass, `ansi1` fail, `muted` skip; untested cases and the Overview tab have none. Tabs are 12.5px with 8px padding; the open one is `accent` and semibold on `raised` with 6px top corners, its icon keeping its status color; the others are `muted` and turn `foreground` on hover. Opening a case scrolls the strip so the tab before and after it are also in view.
- **A banner**, only when there is a problem: 10px padding, 6px corners, a 1px `ansi1` border, 12px text, such as a JSON error over the last good version.
- **The page**, which scrolls up and down. Either:
  - **Overview** (12px sides, 10px top and bottom, 6px gaps):
    - "About this run" when the file has a `context`: an 11.5px semibold `accent` label over the context rendered as Markdown at 12.5px, on `accent` at 8% (`accent + "14"`), 10px×8px padding, 6px corners.
    - Progress: "12 of 20 tested" in `muted` 12px and, when any failed, "· 2 failed" in `ansi1`.
    - The cases by `group`, groups in order of first appearance, each group's name 12px semibold `muted`. A case is a row with a 1px border and 6px corners: the mark (✓ ✗ – ○ in the status color, in a 14px column), the id in `muted`, the title (`muted` once marked). A failed case adds the first line of its note in `muted` 12px, or "Needs a note" in `ansi1`. The keyboard cursor row has an `accent` border while the pane has focus.
  - **One case** (14px sides, 12px top and bottom, 20px gaps):
    - "Checkout · 3 / 20" (group and position) in 12px `muted`; then the mark, the id in `muted` and the title, all 16px semibold.
    - "Purpose" when the case has `purpose`: Markdown in a box with a 1px `accent` border at 38% (`accent + "60"`).
    - "Before you start" when it has `preconditions`: Markdown on `raised`, label `muted`.
    - The steps, 20px apart, numbered in 18px `raised` circles: a "DO" line with the action and, under it on `accent` at 8%, an "EXPECT" line with the expected result. Labels are 10.5px semibold in a 46px column; the texts are Markdown at 12.5px.
    - Three buttons, Pass, Fail and Skip, 28px high, 6px corners, a 14px icon and a 12px label, wrapping on a narrow pane. Each is tinted in its status color (8% fill, 50% border); the case's current status is filled solid with `background` text.
    - A note field, 30px high, 6px corners: `accent` border while typing, `ansi1` with "What went wrong? A failed case needs a note." above it when a failed case has no note.
- **Footer**, `border` line above, 14px sides, 10px top, 8px bottom:
  - On a case page, "← Previous" and "Next →" buttons, 30px high, 1px `input` border, `hover` fill.
  - A message area, 12px: `muted` for progress, `ansi1` for errors, a green ✓ for "Sent to t3".
  - "Submit results", 30px, 12.5px semibold: `solid` with `solid_foreground` once nothing is untested, otherwise `raised` with an `input` border. "Submitting…" on `raised` in `muted` while it saves.
  - A second line of key hints, 11.5px, wrapping; `foreground` when every case is marked, otherwise `muted`.

Every text is in English or Traditional Chinese (`zh-TW`).

## How it behaves

- **Opening.** The pane opens on Overview while every case is untested, and on the first untested case once any is marked. Reopening it later shows what the file holds.
- **Keys** while the pane has focus (click it, or `pane.go` into it):

  | Key | Overview | A case |
  | --- | --- | --- |
  | ← / → | previous / next tab | previous / next tab |
  | j / k, ↓ / ↑ | move the cursor row | next / previous case |
  | Enter | open the cursor's case | |
  | p / f / s | | mark pass / fail / skip; the same key again clears it |
  | n | | write in the note field |
  | g | Overview | Overview |
  | u | undo the last mark | undo the last mark |
  | Shift+Enter | submit | submit |

  Escape leaves the note field; Enter in it also moves on to the next untested case. Clicking a row or a tab opens that page.
- **Marking.** Pass and Skip move to the next untested case, wrapping around, or to Overview when none is left. Fail stays and puts the cursor in the note field, unless the case already has a note: then it moves on like Pass. Each mark is written to the file at once; a note is written 600ms after the last keystroke.
- **The agent edits the file while it is open.** New cases appear as tabs and rows, removed ones vanish (an open removed case goes back to Overview), changed text updates. Writes never undo the other side's change: the pane only ever changes `status`, `note` and `submittedAt`, and only writes over the exact text it read.
- **A broken file.** Invalid JSON or a wrong shape keeps the last good version on screen under a red banner, such as "Not valid JSON: … Showing the last good version."; it clears when the file is fixed. A missing file says "Case file not found: <path>".
- **Submit.** A failed case without a note blocks it: the footer lists the ids in `ansi1` and the first one opens with the note field focused. Otherwise the pane writes `submittedAt` and sends one line to the agent's terminal, such as `[test-run] Results submitted: /abs/run.json (passed 16/20, failed 2, skipped 1, pending 1). Failed: C10 "Shipping missing from the total"; C19 "Wrong date". Pending: C18.` (`resubmitted` once the file already had a `submittedAt`). Notes are cut to 80 characters and at most 10 failures are listed. Submitting again later is allowed and sends again.
- **The agent's status.** The pane does not show it; delivery is `hc send`'s:
  - working, idle or done: the line is pasted and entered at once. An agent that takes typing mid-turn (Claude Code queues it) reads it when it gets to it.
  - blocked on a dialog: `hc send` refuses, and the footer says "Results are saved, but t3 was not notified (…). Ask your agent to read the file."
  - someone is typing in the agent's prompt: `hc send` holds the line until that message is sent, or about a minute (`draft_wait`, 60s by default) after the last key. After 3s the footer says so. The button stays free; a submit while one is still held only saves, because the agent reads the latest results from the file anyway.
- **No agent.** Without an `agent` prop or field, Submit only saves and says "Saved. No agent to notify: tell your agent the results are in the file."
- **Language.** The switch sets the language for every Test Run pane at once and is remembered. Before anyone uses it, `props.lang` (`"en"` or `"zh-TW"`) decides, then English.

## Built from

- **One mod**, `mods/test-run/`: `mod.json` is `{ "place": "none", "focusable": true }`, so it is only ever opened as a pane and `pane.go` can give it the keyboard. `main.js` is the view; `caseFile.js` holds the pure parts (parse and validate, summary, next untested case, grouping, applying edits, the submit line, the save loop); `saveQueue.js` runs one save at a time; `paths.js` brings Windows paths to one form and compares them; `strings.js` the English and Chinese texts; `example.js` a sample run used only by `herdr-app check`; `icons/pass.svg`, `fail.svg`, `skip.svg`, `list.svg` are 24×24 line icons stroked in `currentColor`.
- **Opened by the agent**, next to its own terminal:

  ```sh
  pane=$(herdr-app ls | jq -r --arg t "$HC_TERMINAL_ID" '.. | objects | select(.terminal? == $t) | .pane' | head -1)
  herdr-app do pane.split "$(jq -nc --arg pane "$pane" --arg file "$(pwd -P)/.test-run/run.json" --arg agent "$HC_TERMINAL_ID" \
    '{direction:"right",pane:$pane,mod:"test-run",props:{file:$file,agent:$agent}}')"
  ```

- **Herdr:** 0.1.16 or later (`checking()` and `watchFolder(...).cancel()` arrived there); tested on 0.1.21.
- **Props:** `file` (absolute path to the case file with no symlinks in it, required), `agent` (the terminal to notify, such as `$HC_TERMINAL_ID`; falls back to the file's `agent`), `lang` (`"en"` or `"zh-TW"`).
- **The case file**, version 1:

  ```json
  {
    "version": 1,
    "title": "Checkout acceptance",
    "env": "alpha · local browser",
    "context": "Markdown: the goal of this run and what every case shares.",
    "agent": "t3",
    "submittedAt": null,
    "cases": [
      {
        "id": "C1",
        "group": "Main flow",
        "title": "Pay with a saved card",
        "purpose": "Returning shoppers can pay without typing their card again",
        "preconditions": "Signed in with one saved card",
        "steps": [{ "action": "Open **Checkout**", "expected": "The saved card is selected" }],
        "status": "pending",
        "note": ""
      }
    ]
  }
  ```

  Required: `version` 1, a non-empty `title`, `cases` with unique non-empty `id`s, a non-empty `title` and a `steps` array whose items have string `action` and `expected`. `status` is `pending`, `pass`, `fail` or `skip` (missing means pending); `note`, `context` and `purpose` are strings when present. Unknown fields are kept as they are.
- **`herdr` functions:** `props`, `theme`, `readTextFile`, `writeTextFile(path, text, expected)`, `watchFolder` on the file's folder, `hc(["send", agent, "--json", line])`, `checking`, `nextCommand` (focuses on `"focus"`), `shared`/`setShared` for the language (`test-run.lang`). UI from `gpui-kit` (`View`, `div`, `svg`) and `gpui-base` (`v_flex`, `h_flex`, `InputState`, `Input`, `TextView.markdown`, `ScrollHandle`).
- **Programs:** only `hc`, through `hc()`. No network. It reads and writes the one case file the agent names, which may be anywhere on this machine.

## Watch out

- The notification is pasted into the agent's prompt. Keep it on one line: a newline is an Enter. Do not wait for the agent to be idle before sending (an agent that just finished a turn reports `done`, so `hc send --if idle` refuses it), and do not hold the Submit button until `hc` returns: with a draft in the prompt that can take a minute or more, and there is no way to cancel it.
- Run one save at a time, and let a save asked for meanwhile (a mark, a note, a submit) join the next round and get that round's result. Returning early instead drops a submit's `submittedAt` and its notification. A save that throws counts as failed, or no later save runs.
- `hc()` can reject: catch it, show it as not notified, and clear the in-flight flag in `finally`.
- Track one notification in flight. Without it, every press while `hc` is holding starts another send, and the agent later gets them all at once.
- Save with a retry loop: re-read the file, apply only this pane's pending `status`/`note` edits, write with the text just read as `expected`, retry up to three times when the agent wrote in between. Never write the whole document from memory.
- `render` may not create state. `InputState` is made in `init`, and its placeholder is fixed when it is made, so there is one note input per language, kept in step.
- `overflow_x_scrollbar()` fills its parent: put the scrolling case tabs inside a fixed-height row, or the strip eats the page.
- `ScrollHandle.scroll_to_item` takes one request per layout. Revealing the neighbours and then the open tab takes three frames, so `render` hands them over one at a time with `cx.timer.after(16)`. Drop that queue in `check` mode, where render runs once and a pending timer is reported as stranded.
- `watchFolder` reports the folder as well as files; reload when either the case file or its folder is named. The file is re-read after every change, so a large file costs a parse per edit.
- On macOS `watchFolder` reports real paths: a case file opened as `/tmp/x/run.json` is reported as `/private/tmp/x/run.json`: it never matches, and the pane misses the agent's edits (the first read works, so it looks fine). `herdr` has no way to resolve a symlink, so the agent passes a real path: `$(pwd -P)`, not `$PWD`.
- Windows: one file has several path forms. `watchFolder` reports `\\?\C:\dir\run.json`, an agent in Git Bash passes `/c/dir/run.json` (its `$PWD`), others `C:\dir\run.json`. Compared as given, a change never matches the case file, and the pane misses the agent's edits. So on Windows only (`window()?.platform`), bring every path to `C:/dir/run.json` before using or comparing it, and compare without letter case. Leave paths untouched on macOS and Linux, where a backslash is a legal filename character, and during `herdr-app check`, where `window()` is null.
- Icon paths are `mods/test-run/icons/…`. If the folder is renamed on install, rename these paths too.
- `writeTextFile` and `watchFolder` work on this machine only: the case file must be local, even when the agent's space runs elsewhere.
- Developing: a symlinked mod folder is not reloaded when its files change. Copy the folder into `~/.config/herdr-app/mods/` instead (`scripts/sync.sh`).

## Done when

- `herdr-app check mods/test-run` passes with no warnings.
- An agent opens the pane beside its terminal with the command above; with an all-untested file it shows Overview, otherwise the first untested case.
- Marking with p/f/s and the buttons changes only `status` and `note` in the file; every other field, known or not, stays as it was.
- While you mark, the agent appends a case and edits titles: the new tab appears, and neither side loses a change.
- Breaking the JSON shows the red banner over the last good version; fixing it clears the banner.
- Closing and reopening the pane keeps every mark and note.
- Every step, from opening a case to submitting, works from the keyboard alone, and the pane reads well in both a light and a dark theme.
- Submit with a failed case and no note is refused and opens that case. Otherwise the agent's terminal receives one `[test-run]` line that matches the file.
- Pressing Submit several times in a row sends one line.
- Submitting while you are typing in the agent's prompt frees the button at once, shows the waiting message after 3s, and sends the line right after your message is sent.
