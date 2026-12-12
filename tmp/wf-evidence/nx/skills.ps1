# PROTOTYPE. Disposable sparse clone only, after measure.ps1 with identical env.
$ErrorActionPreference="Stop"
if ((git rev-parse --short=8 HEAD) -ne 'd2e9b0b4' -or (git status --porcelain) -or (git config core.sparseCheckout) -ne 'true'){throw 'Requires clean sparse disposable clone'}
$env:NX_LEGACY_AFFECTED="false"
$env:NX_DAEMON="false"
$env:NX_NO_CLOUD="true"
function Measure-Adw($label,$flags){
 $out=pnpm exec nx run '@lazy-software-factory/adw:test' --outputStyle=static @flags 2>&1
 "Run $label exit $LASTEXITCODE"
 $out | Select-String '^> nx run |Tests  |Cache:|failed .*passed'
}
Measure-Adw present @()
try{
 git sparse-checkout set packages scripts bin docs .github
 if(Test-Path .agents/skills){throw 'fixture still present'}
 Measure-Adw absent @()
 Measure-Adw bypass @('--skipNxCache')
}finally{git sparse-checkout add .agents}
Measure-Adw restored @('--skipNxCache')
