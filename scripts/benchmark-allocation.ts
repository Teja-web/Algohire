import { performance } from 'node:perf_hooks';
import { allocate, type Candidate, type Seat } from '../src/domain.js';
const count=Number(process.env.CANDIDATES ?? 900_000);
const districts=Array.from({length:30},(_,i)=>`district-${String(i).padStart(2,'0')}`);
const seats:Seat[]=Array.from({length:450},(_,i)=>[1,2,3].map(shift=>({centre_id:`centre-${String(i).padStart(3,'0')}`,
 district:districts[i%30],shift,capacity:1000,ground_floor_capacity:400}))).flat();
const people:Candidate[]=Array.from({length:count},(_,i)=>({id:`candidate-${String(i).padStart(7,'0')}`,
 applied_at:new Date(1_700_000_000_000+i*1000).toISOString(),
 district_preferences:[districts[i%30],districts[(i+1)%30],districts[(i+2)%30]],
 needs_ground_floor:i%20===0,needs_scribe:i%100===0}));
const start=performance.now(); const assignments=allocate(people,seats);
const counts=new Map<string,number>();
for (const a of assignments) counts.set(`${a.centre_id}:${a.shift}`,(counts.get(`${a.centre_id}:${a.shift}`)??0)+1);
if (assignments.length!==count || Math.max(...counts.values())>1000) throw Error('Allocation invariant failed');
console.log(JSON.stringify({candidates:count,centres:450,shifts:3,seconds:(performance.now()-start)/1000,maximumOccupancy:Math.max(...counts.values()),memoryMb:Math.round(process.memoryUsage().heapUsed/1e6)}));
