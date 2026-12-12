/**
 * Real-container Docker integration (#85):
 * - build runner image once
 * - one Minimal ADW → Ship + leak check
 * - ≥2 concurrent Minimal ADWs → Ship + isolation + leak check
 * - cancellation releases container/volume/slot
 *
 * Fails clearly when Docker is unavailable (never silent-skip success).
 */
import { assert, describe, it } from "@effect/vitest";
import { beforeAll } from "vitest";
import {
  AdwWorkerAdwStatus,
  AdwWorkerCapability,
  AdwWorkerFrameKind,
  AdwWorkerProgressKind,
  AdwWorkerStep,
  AdwWorkerIsolation,
  AdwWorkerProtocolVersion,
  AdwWorkerSupportLevel,
  AdwWorkerTerminalKind,
} from "@lazy-software-factory/adw-worker";
import {
  dockerSandboxProviderLayer,
  DockerCli,
  DOCKER_WORKSPACE_PATH,
  requireDockerOk,
  SandboxProvider,
} from "@lazy-software-factory/runtime";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AdwProgressStderrLive } from "./adw-progress.ts";
import { DEFAULT_ADW_RUNNER_IMAGE } from "./docker-runner-image.ts";
import { AdwStatus } from "./enums.ts";
import { monorepoRoot } from "./monorepo-root.ts";
import { runMinimalAdwController } from "./run-minimal-adw.ts";

const dockerAvailable = (): boolean => {
  try {
    execFileSync("docker", ["info"], {
      stdio: "ignore",
      timeout: 15_000,
    });
    return true;
  } catch {
    return false;
  }
};

const requireDockerDaemon = (): Effect.Effect<void> =>
  Effect.sync(() => {
    if (!dockerAvailable()) {
      throw new Error(
        "Docker daemon unavailable: real-container integration requires Docker (refusing to skip as success)"
      );
    }
  });

// A deterministic test image must never replace the operator's default worker.
const testTag =
  process.env["ADW_RUNNER_IMAGE_TAG"] ?? `${DEFAULT_ADW_RUNNER_IMAGE}-test`;
const image = process.env["ADW_RUNNER_IMAGE"] ?? testTag;

const buildRunnerImage = (): void => {
  const script = resolve(
    monorepoRoot,
    "packages/adw-worker/runner/build-image.sh"
  );
  execFileSync("bash", [script], {
    cwd: monorepoRoot,
    env: {
      ...process.env,
      ADW_RUNNER_DETERMINISTIC: "1",
      ADW_RUNNER_IMAGE_TAG: testTag,
    },
    stdio: "inherit",
    timeout: 600_000,
  });
};

const dockerProviderLayer = (image: string) =>
  Layer.mergeAll(
    dockerSandboxProviderLayer({
      image,
      maxConcurrentLeases: 4,
      defaultLimits: {
        cpu: 1,
        memoryBytes: 512 * 1024 * 1024,
        pidsLimit: 256,
      },
      containerEnv: {},
    }),
    AdwProgressStderrLive
  );

const readAdwResources = () =>
  Effect.gen(function* () {
    const cli = yield* DockerCli;
    const containers = yield* cli.run({
      args: [
        "ps",
        "--all",
        "--quiet",
        "--filter",
        "label=lazy.software.factory.adw=1",
      ],
    });
    yield* requireDockerOk(containers, "docker ps leak check");
    const volumes = yield* cli.run({
      args: [
        "volume",
        "ls",
        "--quiet",
        "--filter",
        "label=lazy.software.factory.adw=1",
      ],
    });
    yield* requireDockerOk(volumes, "docker volume ls leak check");
    const ids = (text: string) => text.split(/\s+/).filter(Boolean).sort();
    return { containers: ids(containers.stdout), volumes: ids(volumes.stdout) };
  }).pipe(Effect.provide(DockerCli.layer()));

const containerNameForLease = (leaseId: string): string =>
  `lsf-adw-${leaseId.replaceAll("-", "").slice(0, 12)}`;

const stubWorkerSource = (secondLineAction: string): string =>
  [
    "const rl=require('node:readline').createInterface({input:process.stdin,terminal:false});",
    "let lines=0;",
    "const write=(value)=>process.stdout.write(JSON.stringify(value)+'\\n');",
    "rl.on('line',()=>{lines+=1;",
    `if(lines===1){write({protocolVersion:${AdwWorkerProtocolVersion.V1},kind:'${AdwWorkerFrameKind.HandshakeOk}'});}`,
    `else{${secondLineAction};rl.close();}});`,
  ].join("");

describe("Docker real-container Minimal ADW", () => {
  // Keep pre-existing operator volumes intact and check for leaked test resources.
  let baseline: Effect.Success<ReturnType<typeof readAdwResources>>;
  beforeAll(async () => {
    await Effect.runPromise(requireDockerDaemon());
    baseline = await Effect.runPromise(readAdwResources());
    buildRunnerImage();
  });

  const assertNoAdwLeaks = () =>
    readAdwResources().pipe(
      Effect.map((current) => assert.deepStrictEqual(current, baseline))
    );

  it.live(
    "one isolated ADW reaches Ship and releases container + volume",
    () =>
      Effect.gen(function* () {
        const controlled = yield* runMinimalAdwController({
          ticketId: "84",
          prompt: "deterministic docker ship",
          repoUrl: "https://example.test/deterministic.git",
        }).pipe(Effect.provide(dockerProviderLayer(image)));

        assert.strictEqual(
          controlled.outcome.kind,
          AdwWorkerTerminalKind.Completed
        );
        assert.strictEqual(controlled.result.status, AdwStatus.Shipped);
        assert.strictEqual(
          controlled.effectiveCapabilities?.isolation,
          AdwWorkerIsolation.Container
        );
        assert.strictEqual(
          controlled.effectiveCapabilities?.retainedWorkspaces,
          AdwWorkerSupportLevel.Unsupported
        );
        assert.strictEqual(
          controlled.effectiveCapabilities?.diskQuota,
          AdwWorkerSupportLevel.Unsupported
        );
        assert.strictEqual(controlled.effectiveCapabilities?.limits?.cpu, 1);

        yield* assertNoAdwLeaks();
      }),
    { timeout: 900_000 }
  );

  it.live(
    "two concurrent Minimal ADWs reach Ship in separate containers",
    () =>
      Effect.gen(function* () {
        const layer = dockerProviderLayer(image);

        const fiber = yield* Effect.forkChild(
          Effect.all(
            [
              runMinimalAdwController({
                ticketId: "85a",
                prompt: "concurrent docker ship a",
                repoUrl: "https://example.test/deterministic-a.git",
              }),
              runMinimalAdwController({
                ticketId: "85b",
                prompt: "concurrent docker ship b",
                repoUrl: "https://example.test/deterministic-b.git",
              }),
            ],
            { concurrency: 2 }
          ).pipe(Effect.provide(layer))
        );

        // Docker Desktop startup time varies. Observe actual overlap instead
        // of taking a single snapshot before the containers have started.
        const cli = yield* DockerCli;
        let concurrent = 0;
        for (let attempt = 0; attempt < 30 && concurrent < 2; attempt++) {
          yield* Effect.sleep("100 millis");
          const live = yield* cli.run({
            args: [
              "ps",
              "--quiet",
              "--filter",
              "label=lazy.software.factory.adw=1",
              "--filter",
              `ancestor=${image}`,
            ],
          });
          yield* requireDockerOk(live, "concurrent docker ps");
          concurrent = live.stdout
            .split(/\s+/)
            .filter((id) => id && !baseline.containers.includes(id)).length;
        }
        assert.isAtLeast(concurrent, 2, "expected concurrent ADW containers");

        const [a, b] = yield* Fiber.join(fiber);

        assert.strictEqual(a.outcome.kind, AdwWorkerTerminalKind.Completed);
        assert.strictEqual(b.outcome.kind, AdwWorkerTerminalKind.Completed);
        assert.strictEqual(a.result.status, AdwStatus.Shipped);
        assert.strictEqual(b.result.status, AdwStatus.Shipped);
        assert.strictEqual(a.result.ticketId, "85a");
        assert.strictEqual(b.result.ticketId, "85b");
        assert.strictEqual(
          a.effectiveCapabilities?.isolation,
          AdwWorkerIsolation.Container
        );
        assert.strictEqual(
          b.effectiveCapabilities?.isolation,
          AdwWorkerIsolation.Container
        );
        assert.strictEqual(a.effectiveCapabilities?.limits?.cpu, 1);
        assert.strictEqual(b.effectiveCapabilities?.limits?.cpu, 1);

        yield* assertNoAdwLeaks();
      }).pipe(Effect.provide(DockerCli.layer())),
    { timeout: 900_000 }
  );

  it.live(
    "isolation: peer workspace and host sentinel are not reachable",
    () =>
      Effect.gen(function* () {
        const sentinelDir = yield* Effect.tryPromise(() =>
          mkdtemp(join(tmpdir(), "adw-host-sentinel-"))
        );
        const sentinelPath = join(sentinelDir, "SECRET");
        yield* Effect.tryPromise(() =>
          writeFile(sentinelPath, "host-secret-must-not-leak", "utf8")
        );

        const layer = dockerSandboxProviderLayer({
          image,
          maxConcurrentLeases: 4,
        });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const provider = yield* SandboxProvider;
            const leaseA = yield* provider.acquire({
              requirements: {
                hard: [AdwWorkerCapability.WorkspaceExec],
              },
            });
            const leaseB = yield* provider.acquire({
              requirements: {
                hard: [AdwWorkerCapability.WorkspaceExec],
              },
            });
            assert.notStrictEqual(leaseA.id, leaseB.id);

            const cli = yield* DockerCli;
            const nameA = containerNameForLease(leaseA.id);
            const nameB = containerNameForLease(leaseB.id);

            const writeA = yield* cli.run({
              args: [
                "exec",
                nameA,
                "sh",
                "-c",
                `printf 'peer-a' > ${DOCKER_WORKSPACE_PATH}/marker-a`,
              ],
            });
            yield* requireDockerOk(writeA, "write marker in A");

            const readPeer = yield* cli.run({
              args: [
                "exec",
                nameB,
                "sh",
                "-c",
                `cat ${DOCKER_WORKSPACE_PATH}/marker-a`,
              ],
            });
            assert.notStrictEqual(
              readPeer.exitCode,
              0,
              "B must not observe A's workspace marker"
            );

            const hostProbe = yield* cli.run({
              args: [
                "exec",
                nameA,
                "sh",
                "-c",
                `cat ${sentinelPath} 2>/dev/null || true; test -f ${sentinelPath}`,
              ],
            });
            assert.notStrictEqual(
              hostProbe.exitCode,
              0,
              "container must not see host sentinel path"
            );

            // Host source path must not be bind-mounted at workspace.
            const mountProbe = yield* cli.run({
              args: ["inspect", "--format", "{{json .Mounts}}", nameA],
            });
            yield* requireDockerOk(mountProbe, "inspect mounts");
            assert.isFalse(
              mountProbe.stdout.includes(sentinelDir),
              "host sentinel directory must not appear in mounts"
            );
            assert.isFalse(
              /"Type"\s*:\s*"bind"/i.test(mountProbe.stdout) &&
                mountProbe.stdout.includes(monorepoRoot),
              "Factory host checkout must not be bind-mounted"
            );
          })
        ).pipe(Effect.provide(Layer.mergeAll(layer, DockerCli.layer())));

        yield* assertNoAdwLeaks();
      }),
    { timeout: 300_000 }
  );

  it.live(
    "cancellation stops worker and releases container, volume, and capacity slot",
    () =>
      Effect.gen(function* () {
        // Hang after handshake so cancel exercises SIGTERM→SIGKILL + release.
        const started = yield* Deferred.make<void>();
        const progress = {
          protocolVersion: AdwWorkerProtocolVersion.V1,
          kind: AdwWorkerFrameKind.Progress,
          event: {
            kind: AdwWorkerProgressKind.StepEnter,
            step: AdwWorkerStep.Provision,
          },
        };
        const hangWorker = stubWorkerSource(
          "write(" + JSON.stringify(progress) + ");setTimeout(()=>{},6e4)"
        );
        const layer = dockerSandboxProviderLayer({
          image,
          maxConcurrentLeases: 1,
          terminateGrace: "1 seconds",
          workerCommand: "node",
          workerArgs: ["-e", hangWorker],
        });

        yield* Effect.gen(function* () {
          const provider = yield* SandboxProvider;
          const fiber = yield* Effect.forkChild(
            Effect.scoped(
              Effect.gen(function* () {
                const lease = yield* provider.acquire({
                  requirements: {
                    hard: [AdwWorkerCapability.WorkspaceExec],
                  },
                });
                return yield* lease.runWorker(
                  {
                    protocolVersion: AdwWorkerProtocolVersion.V1,
                    ticketId: "85-cancel",
                    prompt: "hang",
                    cwd: DOCKER_WORKSPACE_PATH,
                  },
                  {
                    onProgress: () =>
                      Deferred.succeed(started, undefined).pipe(Effect.asVoid),
                  }
                );
              })
            )
          );

          yield* Deferred.await(started).pipe(Effect.timeout("30 seconds"));
          yield* Fiber.interrupt(fiber);
          yield* Fiber.await(fiber);

          // Capacity slot free again (maxConcurrentLeases: 1).
          yield* Effect.scoped(
            Effect.gen(function* () {
              const again = yield* provider.acquire({
                requirements: {
                  hard: [AdwWorkerCapability.WorkspaceExec],
                },
              });
              assert.isString(again.id);
            })
          );

          yield* assertNoAdwLeaks();
        }).pipe(Effect.provide(layer));
      }),
    { timeout: 300_000 }
  );

  it.live(
    "ADW failure, cancellation, and protocol error release all resources",
    () =>
      Effect.gen(function* () {
        const completedFailureWorker = stubWorkerSource(
          `write({protocolVersion:${AdwWorkerProtocolVersion.V1},kind:'${AdwWorkerFrameKind.Terminal}',outcome:{kind:'${AdwWorkerTerminalKind.Completed}',result:{ticketId:'85-failed',status:'${AdwWorkerAdwStatus.Failed}',detail:'deterministic failure'},effectiveCapabilities:{capabilities:['${AdwWorkerCapability.WorkspaceExec}'],maxConcurrentLeases:1,isolation:'${AdwWorkerIsolation.Container}'}}})`
        );
        const failedOutcome = yield* Effect.scoped(
          Effect.gen(function* () {
            const provider = yield* SandboxProvider;
            const lease = yield* provider.acquire({
              requirements: {
                hard: [AdwWorkerCapability.WorkspaceExec],
              },
            });
            return yield* lease.runWorker(
              {
                protocolVersion: AdwWorkerProtocolVersion.V1,
                ticketId: "85-failed",
                prompt: "fail",
                cwd: DOCKER_WORKSPACE_PATH,
              },
              { onProgress: () => Effect.void }
            );
          })
        ).pipe(
          Effect.provide(
            dockerSandboxProviderLayer({
              image,
              workerCommand: "node",
              workerArgs: ["-e", completedFailureWorker],
            })
          )
        );
        assert.strictEqual(failedOutcome.kind, AdwWorkerTerminalKind.Completed);
        if (failedOutcome.kind === AdwWorkerTerminalKind.Completed) {
          assert.strictEqual(
            failedOutcome.result.status,
            AdwWorkerAdwStatus.Failed
          );
        }
        yield* assertNoAdwLeaks();

        const cancelledWorker = stubWorkerSource(
          `write({protocolVersion:${AdwWorkerProtocolVersion.V1},kind:'${AdwWorkerFrameKind.Terminal}',outcome:{kind:'${AdwWorkerTerminalKind.Cancelled}',detail:'provider cancelled'}})`
        );
        const cancelledOutcome = yield* Effect.scoped(
          Effect.gen(function* () {
            const provider = yield* SandboxProvider;
            const lease = yield* provider.acquire({
              requirements: {
                hard: [AdwWorkerCapability.WorkspaceExec],
              },
            });
            return yield* lease.runWorker(
              {
                protocolVersion: AdwWorkerProtocolVersion.V1,
                ticketId: "85-cancelled-terminal",
                prompt: "cancel",
                cwd: DOCKER_WORKSPACE_PATH,
              },
              { onProgress: () => Effect.void }
            );
          })
        ).pipe(
          Effect.provide(
            dockerSandboxProviderLayer({
              image,
              workerCommand: "node",
              workerArgs: ["-e", cancelledWorker],
            })
          )
        );
        assert.strictEqual(
          cancelledOutcome.kind,
          AdwWorkerTerminalKind.Cancelled
        );
        yield* assertNoAdwLeaks();

        const malformedWorker = stubWorkerSource(
          "process.stdout.write('not-json\\n')"
        );
        const protocolExit = yield* Effect.scoped(
          Effect.gen(function* () {
            const provider = yield* SandboxProvider;
            const lease = yield* provider.acquire({
              requirements: {
                hard: [AdwWorkerCapability.WorkspaceExec],
              },
            });
            return yield* lease.runWorker(
              {
                protocolVersion: AdwWorkerProtocolVersion.V1,
                ticketId: "85-protocol",
                prompt: "malformed",
                cwd: DOCKER_WORKSPACE_PATH,
              },
              { onProgress: () => Effect.void }
            );
          })
        ).pipe(
          Effect.provide(
            dockerSandboxProviderLayer({
              image,
              workerCommand: "node",
              workerArgs: ["-e", malformedWorker],
            })
          ),
          Effect.exit
        );
        assert.strictEqual(protocolExit._tag, "Failure");
        yield* assertNoAdwLeaks();
      }),
    { timeout: 300_000 }
  );
});
