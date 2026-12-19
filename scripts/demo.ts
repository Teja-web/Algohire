import {db} from '../src/infra.js';
import {setTimeout as wait} from 'node:timers/promises';
async function post(path:string,body:object){
 const r=await fetch(process.env.API_URL+path,{method:'POST',headers:{'x-demo-user':'board','content-type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok)throw Error(await r.text());
 return r.json();
}
async function demo(){
 if(process.env.DEMO_SEED==='off')return;
 const state=await db.query('SELECT (SELECT count(*) FROM applicants)=1 AND NOT EXISTS(SELECT FROM outbox) AS fresh');
 if(!state.rows[0].fresh)return;
 for(let i=0;i<60;i++){
  if(await fetch(process.env.API_URL+'/health').then(r=>r.ok).catch(()=>false))break;
  await wait(1000);
 }
 const applicantId='candidate-1';
 await post('/allocation/run',{});
 await post('/attendance',{applicantId,present:true,sourceId:'demo',observedAt:new Date().toISOString()});
 const answers=Array(150).fill('A');
 await post('/batches/demo/sheets',{applicantId,hubId:'demo',shift:1,answers});
 answers.splice(0,4,'B','B','B',null);
 await post('/keys/1',{answers,status:'final'});
 for(let i=0;i<90;i++){
  if((await db.query("SELECT FROM scores JOIN cards USING(applicant_id) WHERE cards.status='ready'")).rowCount){
   const result=await post('/results/prepare',{reason:'Demo final key. Q1 to Q3 changed to B and Q4 was dropped.',releaseAt:new Date().toISOString()});
   await post('/notifications/result/'+result.revision,{});
   console.log('Demo ready',result);
   return;
  }
  await wait(1000);
 }
 throw Error('Check card and score worker logs');
}
demo().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});
