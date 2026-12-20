import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, normalise, score, type Candidate, type Seat } from '../src/domain.js';

test('allocation is deterministic, unique, accessible, and within capacity across generated inputs', () => {
 for (let seed=1;seed<=100;seed++) {
  const candidates:Candidate[]=Array.from({length:30},(_,i)=>({id:`c${i}`,applied_at:new Date(2026,0,1,i).toISOString(),
   district_preferences:['A','B','C'],needs_ground_floor:(i+seed)%7===0,needs_scribe:(i+seed)%11===0}));
  const seats:Seat[]=['A','B','C'].map((district,i)=>({centre_id:`centre-${i}`,district,shift:1,capacity:12,ground_floor_capacity:6}));
  const first=allocate(candidates,seats); const second=allocate([...candidates].reverse(),[...seats].reverse());
  assert.deepEqual(first,second); assert.equal(new Set(first.map(a=>a.applicant_id)).size,candidates.length);
  for (const seat of seats) {
   const assigned=first.filter(a=>a.centre_id===seat.centre_id);
   assert.ok(assigned.length<=seat.capacity);
   assert.ok(assigned.filter(a=>a.ground_floor).length<=seat.ground_floor_capacity);
  }
 }
});
test('retained seats remain fixed after cancellation', () => {
 const people:Candidate[]=['a','b','c'].map(id=>({id,applied_at:`2026-01-0${id.charCodeAt(0)-96}T00:00:00Z`,district_preferences:['A','B','C'],needs_ground_floor:false,needs_scribe:false}));
 const seats:Seat[]=[{centre_id:'A',district:'A',shift:1,capacity:2,ground_floor_capacity:2,cancelled:true},{centre_id:'B',district:'B',shift:1,capacity:3,ground_floor_capacity:3}];
 const result=allocate(people,seats,[{applicant_id:'c',centre_id:'B',shift:1,ground_floor:false}]);
 assert.deepEqual(result.find(r=>r.applicant_id==='c'),{applicant_id:'c',centre_id:'B',shift:1,ground_floor:false});
});
test('dropped and multiple-answer questions score correctly',()=>{
 assert.deepEqual(score(['A','B','C','C'],['A',['B','D'],null,'A']),{raw:2.75,wrong:1});
 assert.equal(normalise(10,10,2,12,4),12);
});

test('seeded cancellations, reopening and retries preserve every unaffected seat',()=>{
 let seed=20261220;
 function random(n:number){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return Math.floor(seed/4294967296*n);
 }
 const seats:Seat[]=Array.from({length:8},(_,i)=>({centre_id:String(i),district:String(i%3),shift:1,capacity:12,ground_floor_capacity:6}));
 const people:Candidate[]=Array.from({length:40},(_,i)=>({id:String(i),district_preferences:[String(random(3)),'1','2'],
  applied_at:new Date(i*1000).toISOString(),needs_ground_floor:i%5===0,needs_scribe:i%7===0}));
 let result=allocate(people,seats);
 for(let step=0;step<250;step++){
  const target=seats[random(seats.length)];
  target.cancelled=seats.filter(s=>s.cancelled).length<4 && random(3)>0;
  const next=allocate(people,seats,result);
  assert.equal(new Set(next.map(a=>a.applicant_id)).size,people.length);
  for(const a of next){
   const person=people[Number(a.applicant_id)];
   if(person.needs_scribe||person.needs_ground_floor)assert(a.ground_floor);
   const old=result.find(r=>r.applicant_id===a.applicant_id)!;
   if(!seats[Number(old.centre_id)].cancelled)assert.deepEqual(a,old);
  }
  for(const s of seats){
   const rows=next.filter(a=>a.centre_id===s.centre_id);
   assert(rows.length<=(s.cancelled?0:s.capacity));
   assert(rows.filter(a=>a.ground_floor).length<=s.ground_floor_capacity);
  }
  result=next;
 }
});
