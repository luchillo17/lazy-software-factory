# Runtime probe

A provisional threshold chosen before running was a 20% median reduction with no material p95 regression or loss of required behavior. These are synthetic worker measurements, not end-to-end Factory or model timings.

Run from repository root with the frozen workspace installed. Install the benchmark dependencies only inside tmp/wf-evidence/runtime with npm install --prefix . --no-save --ignore-scripts @effect/platform-bun@4.2.1 @effect/platform-node@4.2.1 effect@4.2.1 @oven/bun-windows-x64@1.4.5 (Linux uses @oven/bun-linux-x64@1.4.5). Then run node tmp/wf-evidence/runtime/bench.mjs from root. The Linux run used a temporary native Ubuntu directory containing Runtime and adw-worker sources and manifests with local links and the matching 4.2.1 dependencies, @cursor/sdk 1.6.0 and the Bun binary at root. No pnpm, Nx or project runtime change.

The final runs on each OS were sequential. summary.mjs reads the two captured JSONL files. Each cold sample starts a fresh controller and synthetic worker, alternating runtime order. Each warm sample uses a resident controller with a new worker. Parallel means four independent Host provider instances in separate scopes, not a capacity increase on one Host lease. The CLI path runs git --version through the respective Effect platform layer. The Host protocol still uses Runtime’s Node-backed subprocess layer even under Bun.

| OS / engine | Cold, ms | Warm, ms | Four, ms | Git, ms | Four, workers/s | Peak controller KiB | Binary bytes |
|---|---:|---:|---:|---:|---:|---:|---:|
| Windows Node 24.18.0 |1266 / 1277|53.7 / 68.4|78.5 / 97.5|33.9 / 36.6|49|226384|92534088|
| Windows Bun 1.4.5 |421 / 432|43.2 / 44.9|62.9 / 79.1|34.3 / 37.3|62|133944|115378776|
| Ubuntu WSL Node 24.13.0 |385 / 395|18.9 / 20.5|21.7 / 22.8|2 / 2.7|184|165328|121158216|
| Ubuntu WSL Bun 1.4.5 |220 / 228|14.5 / 15.9|16.4 / 18.6|1.4 / 2.3|240|134220|107394952|

Times show median / nearest-rank p95 over 11 cold or 21 warm runs. Controller maxRSS excludes children. Check the raw files for the 350 ms timeout on a child ignoring SIGTERM. Both returned failure after about 0.61 s on Windows and 5.36 s on Linux with the default grace period. Both imported the repository SDK adapter, captured stdout and stderr, ran the Host conformance worker stub from a path with spaces and Unicode, observed its progress and completion and released twice. This does not establish SDK inference, complete cancellation or absence of leaks.

The first exploratory run under concurrent load showed substantial Windows tail variation and used the wrong SDK import condition via require.resolve. The recorded repeat uses the repository adapter directly. These small samples justify a short-process trial. They do not justify switching the default. Warm Windows improvement was 19.6%. Check Docker, explicit cancellation, leak accounting, tooling and a representative paid-work-free full ADW before adoption. Target-repository support is a separate concern.
