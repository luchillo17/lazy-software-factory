# Factory controller restart probe

This is a small experiment for Factory intake and durable ADW execution. It compares where a controller records work. It uses a scripted ADW path, a separate local fake Git host, and no credentials. It does not run the production ADW worker.

## Reproduce

From this directory, using Node 24.18.0 and npm 11.16.0 as tested on Windows, run the following commands. The disposable package pins both dependencies to 4.2.1 and installs independently of the pnpm workspace.

```sh
npm ci --prefix . --ignore-scripts --no-audit --no-fund
node probe.mjs
```

Expect `PASS` after 20 Node child processes. Each trial writes its own ignored `trial-*` directory beside the script. The captured [trace](trace.txt) contains only synthetic labels and counts. The first word on each event identifies the process.

## Five processes per trial

1. **start** records intake for assignment A and suspends it on a human decision about work revision v2. B completes intake while A waits. No Agent runs during this wait. Exit abruptly with code 77.
2. **reply** checks both results. The caller rejects an obsolete v1 decision before delivering the v2 reply twice. A test barrier makes both deliveries finish before the next fault. A builds, passes Test, fails Review, and corrects using the same synthetic Build session. Exit inside the second Test before its result.
3. **ship** completes the path through the second Review. The independent fake Git host commits a PR, then the controller exits before returning the activity result.
4. **recover** looks up the existing PR by an operation key covering repository, assignment, work version and candidate revision. Assert one PR and wait for workflow completion.
5. **verify** checks for retained terminal results in a fresh process.

The SQLite cases register the workflow and poll by deterministic execution ID. There is no new execute call or decision delivery after the Test and Ship crashes. The memory control explicitly resubmits A and redelivers the decision in processes 2 through 4 after asserting both executions disappeared. It also checks both are absent in process 5.

## Observed executions

Each number counts physical entries into the simulated action, including an interrupted entry. The script asserts these counts. The logical path spends one Build attempt and two Review attempts. Physical replays can repeat paid work even when the logical counters look correct.

| Storage and activity boundary | Intake A | Build r1 | Test r1 | Review r1 | Correction | Test r2 | Review r2 | Ship | PRs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| SQLite, one ADW activity | 1 | 3 | 3 | 3 | 3 | 3 | 2 | 2 | 1 |
| SQLite, one activity per step | 1 | 1 | 1 | 1 | 1 | 2 | 1 | 2 | 1 |
| SQLite, candidate loop and Ship separately | 1 | 2 | 2 | 2 | 2 | 2 | 1 | 2 | 1 |
| Memory, per step with resubmission | 4 | 3 | 3 | 3 | 3 | 3 | 2 | 2 | 1 |

A coarse activity repeats the whole candidate loop twice. The hybrid repeats it after the interrupted Test and reuses its result after the ambiguous Ship. The step design reuses the completed correction. Every design re-enters Ship. A separate database with unique operation keys and an explicit lookup prevents duplicate PRs in this model. An actual provider needs reliable reconciliation or an operator decision before retrying an uncertain action.

## Deployment and limits

- Effect 4.2.1 exposes `ClusterWorkflowEngine.layer` over `SingleRunner.layer` with SQL message and reply storage. Here `runnerStorage: "memory"` keeps only runner coordination in memory. The setup uses one active process at a time, a local SQLite file, Web Crypto digest support, four shards, and 100 ms polling. It runs Cluster code without a separate cluster service. Workflow, Cluster and the SQLite driver are marked unstable. A custom engine would assume responsibility for persistence, activity results, deferred wakeups, interruption, scheduling and replay.
- The Factory should retain the accepted work revision, execution ID, decision policy and evidence needed for recovery. The ADW worker owns gates, attempt routing and session use. The engine can replay recorded results. The prototype checks a fixture revision at the caller. A real caller must check authoritative revision and authorization at delivery. The scripted approval is for work, and no merge is attempted.
- A coarse invocation can preserve the existing sandbox worker boundary. Per-step persistence would require durable cooperation with that worker, or an expanded protocol. The hybrid needs a recoverable candidate and separately reconcilable Ship. A revision string alone cannot restore a workspace.
- This probe covers process exits with intact local disks, identical code, deterministic synthetic outputs and one controller. It does not test sandbox retention or expiry, cancellation, resource cleanup, real dispatch, artifact restoration, live Git host behavior, concurrent controllers, power loss, or version migration. B has intake only. The simulated gates and session identifiers are deliberately minimal. The counts do not establish production cost or latency.
