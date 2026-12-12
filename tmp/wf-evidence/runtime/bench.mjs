import {spawnSync} from 'node:child_process'
import {statSync} from 'node:fs'
const base = 'tmp/wf-evidence/runtime/'
const linux=process.platform==='linux'
const bun=(linux?'':base)+'node_modules/@oven/bun-'+(linux?'linux-x64/bin/bun':'windows-x64/bin/bun.exe')
const engines=[process.execPath,bun]
for(const exe of engines)console.log(JSON.stringify({engine:spawnSync(exe,['--version'],{encoding:'utf8'}).stdout.trim(),size:statSync(exe).size}))
function run(index,mode){
 const start=performance.now()
 const r=spawnSync(engines[index],[base+'probe.mjs',mode],{encoding:'utf8',timeout:25000})
 if(r.status!==0)throw Error(mode+' '+r.status+' '+r.stderr.slice(-750))
 const ms=Math.round(performance.now()-start)
 console.log(JSON.stringify({engine:['node','bun'][index],mode,ms,output:mode==='warm'?JSON.parse(r.stdout):r.stdout.trim()}))
}
for(const i of [0,1])run(i,'extra')
for(let n=0;n<11;n++)for(const i of (n%2?[1,0]:[0,1]))run(i,'worker')
for(const i of [0,1])run(i,'warm')
