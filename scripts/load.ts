const base=process.env.API_URL ?? 'http://localhost:3000';
const count=Number(process.env.REQUESTS ?? 500); const concurrency=Number(process.env.CONCURRENCY ?? 25);
let next=0,failed=0; const durations:number[]=[];
const start=performance.now();
await Promise.all(Array.from({length:concurrency},async()=>{
 while(next<count) { next++; const t=performance.now();
  try { const r=await fetch(`${base}/results/candidate-1`,{headers:{'x-demo-user':'candidate-1'}}); if (r.status!==200 || (await r.json()).applicant_id!=="candidate-1") failed++; }
  catch { failed++; }
  durations.push(performance.now()-t);
 }
}));
durations.sort((a,b)=>a-b); const elapsed=(performance.now()-start)/1000;
console.log(JSON.stringify({requests:count,concurrency,seconds:elapsed,rps:count/elapsed,p50:durations[Math.floor(count*.5)],p95:durations[Math.floor(count*.95)],failed},null,2));

if(failed) process.exitCode=1;
