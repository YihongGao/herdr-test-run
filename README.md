# Test Run for Herdr

A [Herdr](https://herdr.dev) mod for running manual tests with your coding agent: a test run in a pane. The agent writes the test cases to a JSON file and opens a pane beside itself; you go through one case at a time, mark it Pass, Fail or Skip, note what went wrong, and press Submit. The results land in the same file, and the agent gets a one-line message telling it to read them.

![Test Run: the agent opens a test run, you mark the cases, the agent fixes what failed](demo.gif)

- One case per page, with its purpose, preconditions and steps (what to do, what to expect).
- An overview with the goal of the run, progress, and every case by group.
- Works from the keyboard alone. English and Traditional Chinese.
- The agent can keep adding or editing cases while you test; neither side overwrites the other.

## Install

Ask the agent running in Herdr:

> Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/YihongGao/herdr-test-run

It needs Herdr 0.1.16 or later, and is tested on 0.1.21.

The mod runs one program, `hc send`, to notify the agent, and reads and writes only the case file the agent names. It makes no network requests.

## Using it with an agent

Tell your agent how, for example in `CLAUDE.md` or `AGENTS.md`:

````markdown
## Test runs (Herdr)

When I ask for a test run in Herdr:

1. Write the cases to a JSON file (format: https://github.com/YihongGao/herdr-test-run#case-file).
   Use an absolute path on this machine, with no symlinks in it.
2. Open the test run beside this terminal:

   ```sh
   file="$(pwd -P)/.test-run/run.json"
   pane=$(herdr-app ls | jq -r --arg t "$HC_TERMINAL_ID" '.. | objects | select(.terminal? == $t) | .pane' | head -1)
   herdr-app do pane.split "$(jq -nc --arg pane "$pane" --arg file "$file" --arg agent "$HC_TERMINAL_ID" \
     '{direction:"right",pane:$pane,mod:"test-run",props:{file:$file,agent:$agent}}')"
   ```

3. Wait. A line starting with `[test-run] Results` means I am done: read the file and act on
   every `fail` and its `note`.
4. To change cases while the pane is open, read the file again right before writing, and keep every
   `status` and `note` as you found them.
````

The commands above need `jq`. The pane's props:

| Prop | |
| --- | --- |
| `file` | Absolute path to the case file, with no symlinks in it. Required. On macOS, through a symlink the pane opens but misses the agent's later edits; `/tmp` is one, so use `/private/tmp`. |
| `agent` | The terminal to notify, such as `$HC_TERMINAL_ID`. Falls back to the file's `agent`. Without either, Submit only saves. |
| `lang` | `"en"` or `"zh-TW"`, used until you pick a language in the pane. |

## Case file

```json
{
  "version": 1,
  "title": "Checkout acceptance",
  "env": "alpha · local browser",
  "context": "Goal of this run, and what every case shares. Markdown.",
  "cases": [
    {
      "id": "C1",
      "group": "Main flow",
      "title": "Pay with a saved card",
      "purpose": "Returning shoppers can pay without typing their card again",
      "preconditions": "Signed in with one saved card",
      "steps": [
        { "action": "Open **Checkout**", "expected": "The saved card is selected" },
        { "action": "Press **Pay**", "expected": "The receipt shows the order number" }
      ]
    }
  ]
}
```

| Field | | |
| --- | --- | --- |
| `version` | required | `1` |
| `title` | required | Shown at the top of the pane. |
| `env` | optional | Where to test, shown under the title. |
| `context` | optional | Markdown, shown as "About this run" on the overview. |
| `agent` | optional | Terminal to notify when the pane has no `agent` prop. |
| `cases[].id` | required | Unique; shown on the tab. |
| `cases[].title` | required | |
| `cases[].steps` | required | `[{ "action", "expected" }]`, both Markdown strings. Can be empty. |
| `cases[].group` | optional | Groups cases on the overview, in order of first appearance. |
| `cases[].purpose` | optional | Markdown: why this case matters. |
| `cases[].preconditions` | optional | Markdown: what to set up first. |
| `cases[].status` | written by the pane | `pending` (or missing), `pass`, `fail`, `skip` |
| `cases[].note` | written by the pane | Required before submitting a failed case. |
| `submittedAt` | written by the pane | ISO time of the last submit. |

The pane only ever writes `status`, `note` and `submittedAt`, and keeps every other field, including ones it does not know.

## Keys

Click the pane, or move into it with `pane.go`, to use them.

| Key | On the overview | On a case |
| --- | --- | --- |
| ← / → | previous / next tab | previous / next tab |
| j / k, ↓ / ↑ | move through the list | next / previous case |
| Enter | open the selected case | |
| p / f / s | | pass / fail / skip (again to clear) |
| n | | write a note (Esc to finish) |
| g | | back to the overview |
| u | undo the last mark | undo the last mark |
| Shift+Enter | submit | submit |

Pass and Skip move on to the next untested case. Fail opens the note, unless the case already has one: then it moves on too.

## Notifications

Submit saves the file, then sends one line to the agent's terminal with `hc send`, for example:

```
[test-run] Results submitted: /work/.test-run/run.json (passed 16/20, failed 2, skipped 1, pending 1). Failed: C10 "Shipping missing from the total"; C19 "Wrong date". Pending: C18.
```

- The line is typed into the agent's prompt, even while the agent is working. Claude Code queues it until it can read it.
- If the agent's prompt has a message you have not sent yet, `hc` waits until you send it, or about a minute after your last key (`draft_wait` in `~/.config/herdr-core/config.toml`). The pane says so, and the line arrives right after your message.
- If the agent is stuck on a dialog, `hc` does not type into it; the pane tells you to ask the agent to read the file.

## Develop

```sh
npm test          # unit tests for the case file logic
npm run check     # herdr-app check mods/test-run
scripts/sync.sh   # copy the mod into ~/.config/herdr-app/mods/test-run
```

Herdr does not reload a symlinked mod folder, so `scripts/sync.sh` copies it; the copy reloads on every sync. [RECIPE.md](RECIPE.md) describes the mod in full, for rebuilding it from scratch.

## License

[Apache-2.0](LICENSE)
