// Offline fixtures only. No subprocess, network, credentials, or environment reads.
import assert from "node:assert/strict";
import test from "node:test";

const fixture = "00000000-0000-4000-8000-000000000001";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function plan({ savedId, thread, idle, allowedTurns = 0 }) {
  assert.ok(Number.isInteger(allowedTurns) && allowedTurns > 0, "turn budget exhausted");
  const args = ["exec", "--cloud", "--json"];
  if (thread !== undefined) {
    assert.equal(savedId, undefined, "resume inherits saved settings");
    assert.ok(uuid.test(thread) && idle === true, "need an idle Cloud UUID");
    return [...args, "resume", thread, "-"];
  }
  assert.ok(typeof savedId === "string" && savedId.trim() && !savedId.startsWith("-"),
    "explicit saved environment required by this probe");
  return [...args, "--env", savedId, "-"];
}

// Reduced JSONL fixture, deliberately conservative. Never act on model text.
function observe(lines, exit, expectedThread) {
  let stage = "initial";
  for (const line of lines) {
    let event;
    try { event = JSON.parse(line); } catch { return "reconcile"; }
    if (!event || stage === "completed") return "reconcile";
    if (event.type === "thread.started" && stage === "initial" &&
        uuid.test(event.thread_id) && (!expectedThread || expectedThread === event.thread_id)) {
      stage = "created";
    } else if (event.type === "turn.started" && stage === "created") {
      stage = "running";
    } else if (event.type === "turn.completed" && stage === "running") {
      stage = "completed";
    } else if (event.type === "turn.failed" || event.type === "error") {
      return "failed";
    } else if (stage !== "running" ||
               !["item.started", "item.updated", "item.completed"].includes(event.type)) {
      return "reconcile";
    }
  }
  return exit === 0 && stage === "completed" ? "inspect evidence" : "reconcile";
}

const stream = [
  { type: "thread.started", thread_id: fixture },
  { type: "turn.started" },
  { type: "item.completed", item: { id: "item_1", type: "agent_message", text: "PASS" } },
  { type: "turn.completed", usage: { input_tokens: 2, output_tokens: 1,
    cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_output_tokens: 0 } },
].map(event => JSON.stringify(event));

test("start binds a saved environment and needs a positive budget", () => {
  assert.throws(() => plan({ savedId: "synthetic" }), /budget/);
  assert.throws(() => plan({ allowedTurns: 1 }), /explicit/);
  assert.deepEqual(plan({ savedId: "synthetic", allowedTurns: 1 }),
    ["exec", "--cloud", "--json", "--env", "synthetic", "-"]);
});

test("resume needs an idle UUID, with no environment override", () => {
  const request = { thread: fixture, idle: true, allowedTurns: 1 };
  assert.deepEqual(plan(request), ["exec", "--cloud", "--json", "resume", fixture, "-"]);
  assert.throws(() => plan({ ...request, savedId: "other" }), /inherits/);
  assert.throws(() => plan({ ...request, idle: false }), /idle/);
  assert.throws(() => plan({ ...request, thread: "--last" }), /idle/);
});

test("lost, malformed, duplicate, mismatched or failed receipts never authorize another turn", () => {
  for (let i = 0; i < stream.length; i++) {
    assert.equal(observe(stream.slice(0, i), 0), "reconcile");
  }
  assert.equal(observe(["{"], 0), "reconcile");
  assert.equal(observe([...stream, ...stream], 0), "reconcile");
  assert.equal(observe(stream, 1), "reconcile");
  assert.equal(observe(stream, 0, fixture.replace(/1$/, "2")), "reconcile");
  for (const type of ["turn.failed", "error"]) {
    assert.equal(observe([...stream.slice(0, 3), JSON.stringify({ type })], 1), "failed");
  }
});

test("a clean transport result still requires independent evidence", () => {
  assert.equal(observe(stream, 0, fixture), "inspect evidence");
});
