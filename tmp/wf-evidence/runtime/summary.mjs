import fs from 'node:fs'
for(const name of ['linux2','windows2']){
const data=fs.readFileSync('tmp/wf-evidence/runtime/'+name+'.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse)
for (const engine of ['node','bun']){
 const rows=data.filter(x=>x.engine===engine)
 const warm=rows.find(x=>x.mode==='warm').output
 console.log(name,engine,rows[0],warm.peakKiB)
 for(const [label,times] of Object.entries({cold:rows.filter(x=>x.mode==='worker').map(x=>x.ms),...warm.times})){
 times.sort((a,b)=>a-b);console.log(label,times.length,times[Math.floor(times.length/2)],times[Math.ceil(times.length*.95)-1],Math.round(1000*times.length*(label==='parallel'?4:1)/times.reduce((a,b)=>a+b,0)))
 }
}
}
