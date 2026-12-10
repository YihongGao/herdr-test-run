// Runs one save at a time. A request made while a save is running joins the next
// round, so every caller gets the result of the round that carried its change,
// including a submit's `submittedAt`.
// runOnce(submittedAt) -> Promise<{ ok, ... }>; start(loop) runs the async loop.
export function createSaveQueue(runOnce) {
  let running = false;
  let again = false;
  let stamp;
  let waiting = [];

  async function loop() {
    let result;
    do {
      again = false;
      const submittedAt = stamp;
      stamp = undefined;
      const round = waiting;
      waiting = [];
      try {
        result = await runOnce(submittedAt);
      } catch (e) {
        result = { ok: false, error: String(e?.message ?? e) };
      }
      for (const resolve of round) resolve(result);
    } while (result.ok && again);
    if (!result.ok) {
      stamp = undefined;
      const left = waiting;
      waiting = [];
      for (const resolve of left) resolve(result);
    }
    running = false;
  }

  return function request(submittedAt, start) {
    if (submittedAt !== undefined) stamp = submittedAt;
    const done = new Promise((resolve) => waiting.push(resolve));
    if (running) {
      again = true;
    } else {
      running = true;
      start(loop);
    }
    return done;
  };
}
