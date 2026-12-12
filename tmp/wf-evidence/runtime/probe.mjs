// Throwaway probe. Run from the repo root. No agent calls.
import { Effect, Stream } from "effect"
import { ChildProcess } from "effect/process"
import { SandboxProvider } from "../../../packages/runtime/src/sandbox-provider.ts"
import { readFileSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
const platform = globalThis.Bun ? await import("@effect/platform-bun/BunServices") : await import("@effect/platform-node/NodeServices")
const source = readFileSync("packages/runtime/src/sandbox-provider.conformance.ts","utf8")
const stub = source.split("const stubWorkerSource = `")[1].split("`;")[0]
const wire = {V1:1,HandshakeOk:"handshake_ok",Progress:"progress",StepEnter:"step_enter",Provision:"provision",Terminal:"terminal",Completed:"completed",Shipped:"shipped",WorkspaceExec:"workspace_exec",Host:"host"}
const dir=mkdtempSync(join(tmpdir(),"wf smoke å "))
const file=join(dir,"worker.mjs")
writeFileSync(file,stub.replace(/\$\{\w+\.(\w+)\}/g,(_,k)=>wire[k]).replaceAll("\\\\n","\\n"))
const command=process.execPath
const worker=Effect.scoped(Effect.gen(function*(){
 const p=yield* SandboxProvider
 const lease=yield* p.acquire({requirements:{hard:[wire.WorkspaceExec]},cwd:dir})
 const events=[]
 const out=yield* lease.runWorker({protocolVersion:1,ticketId:"conformance",prompt:"stub",cwd:dir},{onProgress:e=>Effect.sync(()=>events.push(e.kind))})
 yield* lease.release()
 yield* lease.release()
 if(out.kind!==wire.Completed || events.join()!==wire.StepEnter) throw Error("protocol")
})).pipe(Effect.provide(SandboxProvider.host({workerLaunch:{command,args:[file]},terminateGrace:"1 seconds"})))
const cli=Effect.scoped(Effect.gen(function*(){
 const proc=yield* ChildProcess.make("git",["--version"])
 const [out,err,exit]=yield* Effect.all([proc.stdout.pipe(Stream.decodeText(),Stream.mkString),proc.stderr.pipe(Stream.decodeText(),Stream.mkString),proc.exitCode],{concurrency:"unbounded"})
 if(!out.startsWith("git version")||err||Number(exit)!==0)throw Error("git")
})).pipe(Effect.provide(platform.layer))
const ops={cli,worker,parallel:Effect.all([worker,worker,worker,worker],{concurrency:4})}
const go=e=>Effect.runPromise(e)
try {
 const [mode="warm"]=process.argv.slice(2)
 if(mode==="warm"){
   const times={}
   for(const [name,e] of Object.entries(ops)){
    await go(e)
    times[name]=[]
    for(let i=0;i<21;i++){const t=performance.now();await go(e);times[name].push(Math.round(10*(performance.now()-t))/10)}
   }
   console.log(JSON.stringify({times,peakKiB:process.resourceUsage().maxRSS}))
 }else if(mode==="extra"){
   const sdk=await import("../../../packages/runtime/src/cursor-sdk.ts")
   console.log("SDK adapter loaded",!!sdk.CursorSdkLive)
   await go(Effect.scoped(Effect.gen(function*(){
     const p=yield* SandboxProvider
     const box=yield* p.create({cwd:dir})
     const io=yield* box.exec({command,argv:["-e","console.log('out');console.error('err')"]})
     console.log("pipes",io.stdout.trim(),io.stderr.trim(),io.exitCode)
     const t=performance.now()
     const slow=yield* box.exec({command,argv:["-e","process.on('SIGTERM',()=>{});setTimeout(()=>{},8500)"],timeoutMs:350}).pipe(Effect.exit)
     console.log("timeout",slow._tag,Math.round(performance.now()-t))
     yield* box.destroy()
   })).pipe(Effect.provide(SandboxProvider.Host)))
 }else await go(ops[mode])
} finally {unlinkSync(file);rmdirSync(dir)}
