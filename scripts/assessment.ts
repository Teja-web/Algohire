import QRCode from 'qrcode';
﻿import assert from 'node:assert/strict';
import {db,redis,jobs} from '../src/infra.js';
import {setTimeout as wait} from 'node:timers/promises';
const base=process.env.API_URL!;
async function request(path:string,body?:object,user='board'){
 return fetch(path.startsWith('http')?path:base+path,{method:body?'POST':'GET',
 headers:{'x-demo-user':user,'content-type':'application/json'},body:JSON.stringify(body)});
}
async function call(path:string,body?:object,user?:string){
 const r=await request(path,body,user);
 if(!r.ok) throw Error(path+' '+await r.text());
 return r.json();
}
async function until(check:()=>Promise<boolean>,label:string){
 for(let i=0;i<180;i++){if(await check())return;await wait(500);}
 throw Error('Timed out: '+label);
}
async function count(sql:string){return (await db.query(sql)).rows.length}
async function run(){
 if(process.env.ISOLATED!=='yes') throw Error('Use the isolated assessment script');
 await until(async()=>fetch(base+'/health').then(r=>r.ok).catch(()=>false),'API');
 assert.equal(await count('SELECT id FROM applicants'),1,'Start with a fresh test project');
 const ids=['candidate-1',...Array.from({length:19},(_,i)=>'demo-'+i)];
 for(const id of ids.slice(1)) await call('/applicants',{id,name:id,dob:'1998-01-01',preferences:['North','Central','South'],groundFloor:true,waiver:id!==ids[1]},id);
 const applicantId=ids[1], gateway='http://gateway:3000/';
 const {gateway_key:key}=await call('/payments',{applicantId},applicantId);
 const clock=(time:string|null)=>call('/admin/clock',{time});
 await clock('2026-01-01T00:00:00Z');
 assert.equal((await request(gateway+'charge',{key,timeout:true})).status,504);
 assert.equal((await call(gateway+'status?key='+encodeURIComponent(key))).status,'paid');
 assert.equal((await call(gateway+'charge',{key})).inserted,false);
 await call(gateway+'callback',{key});
 await clock('2026-01-01T01:00:00Z');
 await call(gateway+'callback',{key});
 assert.equal((await call('/payments',{applicantId},applicantId)).status,'paid');
 assert.equal(await count("SELECT id FROM outbox WHERE type='PaymentConfirmed'"),1);
 console.log('1 PASS: timeout, retry, callbacks one simulated hour apart');
 const started=Date.now();
 assert.equal((await call('/allocation/run',{})).total,20);
 const seats=async()=>(await db.query('SELECT * FROM allocations ORDER BY applicant_id')).rows;
 const first=await seats();
 assert.equal(first.length,20);
 assert(first.every(r=>r.shift===1 && r.centre_id==='centre-1' && (r.ground_floor||r.applicant_id===ids[0])));
 assert.equal((await call('/allocation/run',{})).changed,0);
 assert.deepEqual(await seats(),first);
 console.log('2 PASS: live fixture, 20 candidates');
 await until(async()=>await count("SELECT * FROM cards WHERE status='ready'")===20,'cards');
 assert(await redis.get('fault:killed'));
 assert.equal(await count("SELECT id FROM outbox WHERE type='CardReady'"),20);
 for(const id of ids){
  const r=await request('/admit/'+id+'/download',undefined,id);
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0,4).toString(),'%PDF');
 }
 console.log('4 PASS: 20 PDFs with SIGKILL, elapsed ms',Date.now()-started);
 await db.query("INSERT INTO centres(id,district,ground_floor_capacity) VALUES('replacement','North',100)");
 await db.query("INSERT INTO centre_shifts VALUES('replacement',1,200)");
 assert.equal((await request('/centres/missing/cancel',{})).status,404);
 await call('/centres/centre-1/cancel',{});
 await call('/centres/centre-1/cancel',{});
 assert.equal(await count("SELECT * FROM outbox WHERE type='CentreCancelled'"),1);
 for(const id of ids)assert.equal((await call('/qr/'+id+'/1')).valid,false);
 const photoData=await QRCode.toDataURL('synthetic photo fixture');
 const updatePhoto=()=>fetch(base+'/applicants/'+applicantId+'/photo',{method:'PATCH',
  headers:{'content-type':'application/json','x-demo-user':applicantId},body:JSON.stringify({photoData})});
 const queue=jobs.get('card')!;
 await queue.pause();
 try {
  assert.equal((await call('/allocation/run',{})).changed,20);
  assert.equal((await call('/allocation/run',{})).changed,0);
  const retries=await Promise.all([updatePhoto(),updatePhoto()]);
  for(const response of retries){
   assert.equal(response.status,200);
   assert.equal((await response.json()).revision,3);
  }
 } finally { await queue.resume(); }
 await until(async()=>await count("SELECT * FROM notifications WHERE topic='centre-change-2' AND status='delivered'")===20,'move notices');
 assert((await seats()).every(r=>r.centre_id==='replacement'));
 for(const id of ids)assert.equal((await call('/qr/'+id+'/2')).valid,id!==applicantId);
 console.log('3 PASS: old QR invalid, replacement issued and delivered once');
 assert.equal((await call('/qr/'+applicantId+'/2')).valid,false);
 await until(async()=>(await call('/qr/'+applicantId+'/3')).valid,'photo reissue');
 assert.equal(await count('SELECT * FROM cards WHERE revision=3'),1);
 assert.equal(await count("SELECT * FROM cards WHERE status='ready'"),20);
 console.log('5 PASS: photo change replaced exactly one card');
 const answers=Array(150).fill('A');
 const upload=(id:string,hubId:string)=>call('/batches/b1/sheets',{applicantId:id,hubId,answers,shift:1});
 for(const id of ids)await call('/attendance',{applicantId:id,present:true,sourceId:id,observedAt:'2026-01-01T01:00:00Z'});
 for(const id of ids.slice(0,10))assert((await upload(id,'north')).accepted);
 assert.equal(await count('SELECT * FROM sheets'),10);
 for(const id of ids.slice(10))assert((await upload(id,'north')).accepted);
 for(let i=0;i<2;i++)for(const id of ids)assert.equal((await upload(id,'south')).accepted,false);
 assert.equal(await count('SELECT * FROM sheets'),20);
 console.log('7 PASS: interrupted between sheets, resumed and replayed twice');
 const observe=(present:boolean,minute:number)=>call('/attendance',{applicantId,present,sourceId:'offline-'+minute,observedAt:'2026-01-01T01:0'+minute+':00Z'});
 await observe(false,3);
 await observe(true,2);
 await until(async()=>await count("SELECT * FROM sheets WHERE status='flagged_absent'")===1,'absence');
 for(const version of [1,2]){
  if(version===2)answers.splice(0,4,'B','B','B',null);
  await call('/keys/1',{answers,status:'final'});
  if(version===1){
   await until(async()=>await count('SELECT * FROM scores')===19,'present candidates');
   assert.equal((await db.query('SELECT * FROM scores WHERE applicant_id=$1',[applicantId])).rowCount,0);
   await observe(true,4);
   console.log('15 PASS: older presence ignored, absent sheet excluded');
  }
  await until(async()=>await count('SELECT * FROM scores WHERE key_version='+version)===20,'scores');
  const releaseAt='2026-01-01T0'+(version+1)+':00:00Z';
  await call('/results/prepare',{releaseAt,reason:version===1?'Initial':'Changed Q1-3 and dropped Q4'});
  if(version===1)assert.equal((await request('/results/candidate-1')).status,404);
  await clock(releaseAt);
  for(const id of ids){
   const r=await call('/results/'+id,undefined,id);
   assert.equal(r.key_version,version);
   assert.equal(Number(r.raw),version===1?150:146.25);
   assert.equal(Number(r.normalised),Number(r.raw));
  }
 }
 assert(await redis.get('fault:scoreKilled'));
 assert.equal(await count("SELECT * FROM outbox WHERE type='SheetScored'"),40);
 console.log('11 PASS: re-scoring recovered after SIGKILL');
 assert.equal(await count('SELECT * FROM scores'),40);
 assert.equal((await request('/results/candidate-1',undefined,applicantId)).status,403);
 console.log('10 PASS: two score versions, release gate and privacy');
 await call('/notifications/result/2',{});
 await call('/notifications/result/2',{});
 await until(async()=>await count("SELECT * FROM notifications WHERE topic NOT LIKE 'centre-change-%' AND channel='whatsapp' AND status='delivered'")===20,'fallback');
 assert.equal(await count("SELECT * FROM notifications WHERE topic NOT LIKE 'centre-change-%'"),40);
 console.log('13 PASS: forced SMS loss, one fallback per candidate');
 await until(async()=> (await fetch('http://department:3000/revisions/2')).text().then(s=>s.includes('Changed Q1')),'department');
 const projection=async()=>(await db.query('SELECT * FROM results WHERE revision=2 ORDER BY applicant_id')).rows;
 const original=await projection();
 await db.query('DELETE FROM results WHERE revision=2');
 await call('/results/2/rebuild',{});
 assert.equal((await call('/results/candidate-1')).revision,2);
 assert.deepEqual(await projection(),original);
 console.log('18 PASS: restored every projected row');
}
run().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});
