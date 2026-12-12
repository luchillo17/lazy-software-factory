# PROTOTYPE. Run only in a clean disposable copy of d2e9b0b4, after frozen install.
$ErrorActionPreference='Stop'
if((git rev-parse --short=8 HEAD) -ne "d2e9b0b4" -or (git status --porcelain)){throw "Use a clean disposable clone"}
$env:NX_NO_CLOUD="true"
$env:NX_DAEMON="false"
$env:NO_COLOR="1"
function Measure-Tasks($case,$mode,$taskArgs) {
  $env:NX_LEGACY_AFFECTED=$mode
  $clock=[Diagnostics.Stopwatch]::StartNew()
  $out=pnpm exec nx @taskArgs --outputStyle=static 2>&1
  $code=$LASTEXITCODE
  $elapsed=[math]::Round($clock.Elapsed.TotalSeconds,2)
  $lines=$out | ForEach-Object { "$_" -replace '\x1B\[[0-9;]*[mK]','' }
  $runs=@($lines | Where-Object {$_ -match '^> nx run ' } | ForEach-Object { $_ -replace '^> nx run @lazy-software-factory/','' })
  [pscustomobject]@{case=$case;legacy=$mode;seconds=$elapsed;exit=$code;tasks=$runs} | ConvertTo-Json -Compress | Tee-Object -FilePath "$PSScriptRoot/results.jsonl" -Append
  if($code){$lines | Select-Object -Last 40;throw "failed $case"}
}
$full=@('run-many','-t','build','test','typecheck')
Measure-Tasks cold true $full
Measure-Tasks warm true $full
function Invoke-Change($case,$path,$extra) {
  $original=[IO.File]::ReadAllBytes((Resolve-Path $path))
  try{
    [IO.File]::AppendAllText((Resolve-Path $path),$extra)
    $a=@('affected','-t','build','test','typecheck',"--files=$path")
    Measure-Tasks $case false $a
    Measure-Tasks $case true $a
  }finally{[IO.File]::WriteAllBytes((Resolve-Path $path),$original)}
}
Invoke-Change test packages/runtime/src/sandbox-provider.conformance.spec.ts "`n// test probe`n"
Invoke-Change impl packages/runtime/src/default-local-model.ts '
const probe = Math.abs(-1);
'
Invoke-Change api packages/runtime/src/index.ts "`nexport type Probe = number;`n"
Invoke-Change lock pnpm-lock.yaml "`n# lockfile probe`n"
Invoke-Change shared tsconfig.base.json "`n "
Invoke-Change sdkManifest packages/runtime/package.json "`n "
$env:LSF_PROBE_TARGET="other-platform"
Measure-Tasks syntheticPlatform false @('run','@lazy-software-factory/adw-worker:test')
Measure-Tasks uncached false ($full + @('--skipNxCache'))
