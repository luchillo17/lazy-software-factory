import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Option, Schema } from "effect";
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster";
import { Digest } from "effect/crypto";
import { Activity, DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow";

const Design = { Coarse: "coarse", Step: "step", Hybrid: "hybrid" };
const Storage = { SQLite: "sqlite", Memory: "memory" };
const Phase = {
  Start: "start", Reply: "reply", Ship: "ship", Recover: "recover", Verify: "verify",
};
const [backend, design, phase, dir] = process.argv.slice(2);
const crash = 77;
const script = fileURLToPath(import.meta.url);
const log = (line) => appendFileSync(join(dir, "events.txt"), phase + " " + line + "\n");

if (!backend) {
  for (const model of Object.values(Design)) trial(Storage.SQLite, model);
  trial(Storage.Memory, Design.Step);
  console.log("PASS");
} else {
  Schema.decodeUnknownSync(Schema.Enum(Storage))(backend);
  Schema.decodeUnknownSync(Schema.Enum(Design))(design);
  Schema.decodeUnknownSync(Schema.Enum(Phase))(phase);
  await controller();
}

function trial(storage, model) {
  const folder = mkdtempSync(join(import.meta.dirname, "trial-"));
  for (const step of Object.values(Phase)) {
    const child = spawnSync(process.execPath, [script, storage, model, step, folder], {
      timeout: 30000, stdio: "inherit",
    });
    if (child.error) throw child.error;
    const abrupt = [Phase.Start, Phase.Reply, Phase.Ship].includes(step);
    assert.equal(child.status, abrupt ? crash : 0, step);
  }
  const events = readFileSync(join(folder, "events.txt"), "utf8");
  console.log(storage + "/" + model + "\n" + events.trim());
  const count = (what) => events.split(what).length - 1;
  const memory = storage === Storage.Memory;
  const loops = memory || model === Design.Coarse ? 3 : model === Design.Hybrid ? 2 : 1;
  assert.equal(count("intake A"), memory ? 4 : 1);
  assert.equal(count("intake B"), 1);
  assert.equal(count("caller rejected"), memory ? 3 : 1);
  assert.equal(count("delivered"), memory ? 6 : 2);
  assert.equal(count("Build r1"), loops);
  assert.equal(count("Test r1"), loops);
  assert.equal(count("Review r1"), loops);
  assert.equal(count("correct r2"), loops);
  assert.equal(count("Test r2"), memory || model === Design.Coarse ? 3 : 2);
  assert.equal(count("Review r2"), memory || model === Design.Coarse ? 2 : 1);
  assert.equal(count("created PR"), 1);
  assert.equal(count("found PR"), 1);
  assert.equal(count("Ship entered"), 2);
}

// Model one deterministic worker path. A failed Review resumes the same Build
// session and spends a Review attempt only. The successful Review returns a
// compact simulated candidate reference. No real worker or sandbox is invoked.
function candidate(perStep) {
  const step = (name, success, fn) => {
    const execute = Effect.sync(fn);
    return perStep ? Activity.make({ name, success, execute }) : execute;
  };
  return Effect.gen(function* () {
    const session = yield* step("build", Schema.String, () => {
      log("Build r1");
      return "session-A";
    });
    const buildAttempts = 1;
    let reviewAttempts = 0;
    for (const revision of ["r1", "r2"]) {
      if (revision === "r2") {
        yield* step("correct", Schema.Void, () => {
          assert.equal(session, "session-A");
          log("correct r2");
        });
      }
      const passed = yield* step("test-" + revision, Schema.Boolean, () => {
        log("Test " + revision);
        if (revision === "r2" && phase === Phase.Reply) {
          log("exit before Test result");
          process.exit(crash);
        }
        return true;
      });
      assert.equal(passed, true);
      assert.ok(++reviewAttempts <= 3 && buildAttempts <= 5);
      const accepted = yield* step("review-" + revision, Schema.Boolean, () => {
        const approved = revision === "r2";
        log("Review " + revision + (approved ? " pass" : " fail"));
        return approved;
      });
      if (accepted) {
        assert.deepEqual([buildAttempts, reviewAttempts], [1, 2]);
        return revision;
      }
    }
    throw new Error("No approved candidate");
  });
}

async function controller() {
  const memory = backend === Storage.Memory;
  const engine = memory ? WorkflowEngine.layerMemory : ClusterWorkflowEngine.layer.pipe(
    Layer.provide(SingleRunner.layer({
      runnerStorage: "memory",
      shardingConfig: { shardsPerGroup: 4, entityMessagePollInterval: 100, entityReplyPollInterval: 100 },
    })),
    Layer.provide([SqliteClient.layer({ filename: join(dir, "workflow.db") }), Digest.layerWebCrypto]),
  );

  // Independent fake Git host. No common transaction with the workflow database.
  const host = new DatabaseSync(join(dir, "host.db"));
  host.exec("CREATE TABLE IF NOT EXISTS prs (id INTEGER PRIMARY KEY, operation TEXT UNIQUE)");
  const ship = (revision) => Effect.sync(() => {
    log("Ship entered");
    assert.equal(revision, "r2");
    const operation = "synthetic-repo:A:v2:" + revision;
    const found = host.prepare("SELECT id FROM prs WHERE operation = ?").get(operation);
    if (found) {
      log("found PR " + found.id);
      return "PR-" + found.id;
    }
    const row = host.prepare("INSERT INTO prs(operation) VALUES (?)").run(operation);
    log("created PR " + row.lastInsertRowid + ", exit before receipt");
    assert.equal(phase, Phase.Ship);
    process.exit(crash);
  });

  const workflow = Workflow.make("FactoryRecoveryProbe", {
    payload: { assignment: Schema.String, version: Schema.String, pause: Schema.Boolean },
    success: Schema.String,
    idempotencyKey: ({ assignment, version }) => assignment + ":" + version,
  });
  const decision = DurableDeferred.make("authorize-A-v2", { success: Schema.String });
  const repliesSent = Promise.withResolvers();
  const layer = workflow.toLayer(({ assignment, version, pause }) => Effect.gen(function* () {
    const work = yield* Activity.make({
      name: "intake",
      success: Schema.String,
      execute: Effect.sync(() => {
        log("intake " + assignment);
        return assignment + "-" + version;
      }),
    });
    if (!pause) return work;
    const approved = yield* DurableDeferred.await(decision);
    assert.equal(approved, work);
    // Test barrier so both deliveries finish before injecting any crash.
    if (phase === Phase.Reply || memory) yield* Effect.promise(() => repliesSent.promise);
    if (design === Design.Coarse) {
      return yield* Activity.make({
        name: "ADW", success: Schema.String, execute: candidate(false).pipe(Effect.flatMap(ship)),
      });
    }
    const revision = design === Design.Step
      ? yield* candidate(true)
      : yield* Activity.make({ name: "candidate", success: Schema.String, execute: candidate(false) });
    return yield* Activity.make({ name: "Ship", success: Schema.String, execute: ship(revision) });
  })).pipe(Layer.provideMerge(engine));

  const run = Effect.gen(function* () {
    const a = { assignment: "A", version: "v2", pause: true };
    const b = { assignment: "B", version: "v2", pause: false };
    const id = yield* workflow.executionId(a);
    const other = yield* workflow.executionId(b);
    const status = (key) => workflow.poll(key).pipe(Effect.map(Option.getOrUndefined));
    const wait = Effect.fnUntraced(function* (key, expected, result) {
      for (let n = 0; n < 200; n++) {
        const value = yield* status(key);
        if (value?._tag === expected) {
          if (result) {
            assert.equal(value.exit._tag, "Success");
            assert.equal(value.exit.value, result);
          }
          return;
        }
        yield* Effect.sleep(50);
      }
      throw new Error("Timed out waiting for " + expected);
    });
    if (phase === Phase.Start) {
      yield* workflow.execute(a, { discard: true });
      yield* wait(id, "Suspended");
      assert.equal(yield* workflow.execute(b), "B-v2");
      yield* wait(id, "Suspended");
      log("A suspended, B complete, exit");
      process.exit(crash);
    }
    if (memory) {
      assert.equal(yield* status(id), undefined);
      assert.equal(yield* status(other), undefined);
      log("A and B absent");
      if (phase === Phase.Verify) return;
      log("resubmit A and redeliver decision");
      yield* workflow.execute(a, { discard: true });
      yield* wait(id, "Suspended");
    } else {
      yield* wait(other, "Complete", "B-v2");
      if (phase === Phase.Reply) {
        yield* wait(id, "Suspended");
        log("A still suspended, B still complete");
      }
    }
    if (phase === Phase.Reply || memory) {
      const token = DurableDeferred.tokenFromExecutionId(decision, { workflow, executionId: id });
      for (const value of ["A-v1", "A-v2", "A-v2"]) {
        if (value !== a.assignment + "-" + a.version) {
          log("caller rejected obsolete decision " + value);
          yield* wait(id, "Suspended");
          continue;
        }
        yield* DurableDeferred.succeed(decision, { token, value });
        log("delivered " + value);
      }
      repliesSent.resolve();
    }
    yield* wait(id, "Complete", "PR-1");
    assert.equal(host.prepare("SELECT count(*) AS n FROM prs").get().n, 1);
    log("A complete PR-1");
  });
  try {
    await Effect.runPromise(run.pipe(Effect.provide(layer)));
  } finally {
    host.close();
  }
}
