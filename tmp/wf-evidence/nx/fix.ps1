# Disposable test only. Preserve inferred inputs verbatim from the pinned plugin.
$ErrorActionPreference="Stop"
$env:NX_LEGACY_AFFECTED="false"
$env:NX_DAEMON="false"
$env:NX_NO_CLOUD="true"
if ((git rev-parse --short=8 HEAD) -ne 'd2e9b0b4' -or (git status --porcelain) -or (git config core.sparseCheckout) -ne 'true'){throw 'Requires clean sparse disposable clone'}
$path=Resolve-Path 'packages/adw/package.json'
$base=[IO.File]::ReadAllBytes($path)
$inputs=(pnpm exec nx show project '@lazy-software-factory/adw' --json | ConvertFrom-Json).targets.test.inputs
if(!$inputs){throw 'missing inputs'}
try{
 $pkg=Get-Content $path -Raw | ConvertFrom-Json -AsHashtable
 $pkg.nx.targets.test=@{inputs=@($inputs)+@('{workspaceRoot}/.agents/skills/**/*')}
 [IO.File]::WriteAllText($path,($pkg|ConvertTo-Json -Depth 24))
 function Measure-Adw($label,$flags){
 $out=pnpm exec nx run '@lazy-software-factory/adw:test' --outputStyle=static @flags 2>&1
 "Run $label exit $LASTEXITCODE"
 $out | Select-String '^> nx run |Tests  |Cache:|failed .*passed'
}
Measure-Adw present @()
Measure-Adw warm @()
try{
 git sparse-checkout set packages scripts bin docs .github
 if(Test-Path .agents/skills){throw 'fixture still present'}
 Measure-Adw absent @()
 Measure-Adw bypass @('--skipNxCache')
}finally{git sparse-checkout add .agents}
Measure-Adw restored @('--skipNxCache')

}finally{[IO.File]::WriteAllBytes($path,$base)}
