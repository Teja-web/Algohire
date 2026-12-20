import {createHmac} from 'node:crypto';
import { Worker } from 'bullmq';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { score } from './domain.js';
import { bucket, db, ensureBucket, enqueue, event, jobs, now, objects, redis, transaction } from './infra.js';

await ensureBucket();
const role=process.env.ROLE ?? 'dispatch';
if(role!=='dispatch') {
const worker = new Worker(role,async job => {
 if(job.name==='publish'){
  const body=JSON.stringify(job.data);
  const signature=createHmac('sha256',process.env.DEPARTMENT_KEY!).update(body).digest('hex');
  const r=await fetch('http://department:3000/revisions',{method:'POST',body,headers:{'content-type':'application/json','x-signature':signature},signal:AbortSignal.timeout(3000)});
  if(!r.ok)throw Error('Department returned '+r.status);
 }
 if (job.name === 'card') {
  const {applicantId,revision}=job.data;
  // Only the isolated assessment stack enables fault injection.
  if(process.env.CRASH_AFTER && await redis.incr('fault:cards')===Number(process.env.CRASH_AFTER)+1){
   await redis.set('fault:killed',job.id!);
   process.kill(process.pid,'SIGKILL');
  }
  const q=await db.query(`SELECT a.name,a.photo_url,x.centre_id,x.shift,x.revision AS allocation_revision,c.status
   FROM applicants a JOIN allocations x ON x.applicant_id=a.id JOIN cards c ON c.applicant_id=a.id
   WHERE a.id=$1 AND c.revision=$2`,[applicantId,revision]);
  if (!q.rowCount || q.rows[0].status!=='queued') return;
  const row=q.rows[0]; const qr=`${process.env.PUBLIC_URL ?? 'http://localhost:3000'}/qr/${applicantId}/${revision}`;
  const image=await QRCode.toDataURL(qr);
  const pdf=new PDFDocument(); const chunks:Buffer[]=[];
  pdf.on('data',(chunk:Buffer)=>chunks.push(chunk));
  const finished=new Promise<Buffer>(resolve=>pdf.on('end',()=>resolve(Buffer.concat(chunks))));
  pdf.fontSize(24).text('ParikshaHub Admit Card').moveDown();
  pdf.fontSize(14).text(`Candidate: ${row.name}`).text(`ID: ${applicantId}`).text(`Centre: ${row.centre_id}`).text(`Shift: ${row.shift}`);
  if (row.photo_url) {
   const imageChunks:Buffer[]=[];
   for await (const chunk of await objects.getObject(bucket,row.photo_url)) imageChunks.push(Buffer.from(chunk));
   pdf.image(Buffer.concat(imageChunks),300,120,{fit:[120,120]});
  } else pdf.text('Photo not supplied');
  pdf.image(Buffer.from(image.split(',')[1],'base64'),50,250,{width:120}); pdf.end();
  const data=await finished; const key=`cards/${applicantId}/${revision}.pdf`;
  await objects.putObject(bucket,key,data);
  await transaction(async c => {
   const updated=await c.query("UPDATE cards SET status='ready',object_key=$1,issued_at=now() WHERE applicant_id=$2 AND revision=$3 AND status='queued' RETURNING applicant_id",[key,applicantId,revision]);
   // A photo can supersede the queued replacement. Notify once per seat change.
   if(updated.rowCount && row.allocation_revision>1){
    const id='move-'+applicantId+'-'+row.allocation_revision;
    const sent=await c.query(`INSERT INTO notifications(id,applicant_id,channel,topic,vendor_key)
     VALUES($1,$2,'sms',$3,$1) ON CONFLICT DO NOTHING`,[id,applicantId,'centre-change-'+row.allocation_revision]);
    if(sent.rowCount) await event(c,'NotificationRequested',id,{});
   }
   if (updated.rowCount) await event(c,'CardReady',applicantId,{revision});
  });
 }
 if (job.name === 'score') {
  await transaction(async c => {
  await c.query('SELECT id FROM sheets WHERE id=$1 FOR UPDATE',[job.data.sheetId]);
  const q=await c.query(`SELECT s.*,(SELECT present FROM attendance WHERE applicant_id=s.applicant_id FOR SHARE) AS present FROM sheets s WHERE s.id=$1`,[job.data.sheetId]);
  if (!q.rowCount) return; const sheet=q.rows[0];
  if (sheet.present!==true) { await c.query("UPDATE sheets SET status=$1 WHERE id=$2",[sheet.present===false?'flagged_absent':'awaiting_attendance',sheet.id]); return; }
  await c.query("UPDATE sheets SET status='uploaded' WHERE id=$1 AND status<>'uploaded'",[sheet.id]);
  const k=await c.query("SELECT version,answers FROM answer_keys WHERE shift=$1 AND status='final' ORDER BY version DESC LIMIT 1",[sheet.shift]);
  if (!k.rowCount) return;
  if(process.env.SCORE_CRASH_AFTER && k.rows[0].version===2 &&
     await redis.incr('fault:rescore')===Number(process.env.SCORE_CRASH_AFTER)+1){
   await redis.set('fault:scoreKilled',job.id!);
   process.kill(process.pid,'SIGKILL');
  }
  const mark=score(sheet.answers,k.rows[0].answers);
   const inserted=await c.query(`INSERT INTO scores(applicant_id,key_version,sheet_id,raw,wrong) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT DO NOTHING RETURNING applicant_id`,[sheet.applicant_id,k.rows[0].version,sheet.id,mark.raw,mark.wrong]);
   if (inserted.rowCount) await event(c,'SheetScored',sheet.applicant_id,{sheetId:sheet.id,keyVersion:k.rows[0].version,...mark});
  });
 }
 if (job.name === 'notify') {
  const q=await db.query('SELECT * FROM notifications WHERE id=$1',[job.data.notificationId]);
  if (!q.rowCount || q.rows[0].status==='delivered') return;
  const n=q.rows[0];
  const receipt=await fetch('http://vendor:3000/send',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:n.vendor_key,channel:n.channel}),signal:AbortSignal.timeout(3000)});
  if(!receipt.ok) throw Error('Vendor unavailable');
  if(!(await receipt.json()).delivered) {
   await transaction(async c=>{
    const changed=await c.query("UPDATE notifications SET status='dropped' WHERE id=$1 AND status='queued' RETURNING id",[n.id]);
    if(!changed.rowCount) return;
    const id=n.id+'-fallback';
    await c.query("INSERT INTO notifications(id,applicant_id,channel,topic,vendor_key) VALUES($1,$2,'whatsapp',$3,$1) ON CONFLICT DO NOTHING",[id,n.applicant_id,n.topic]);
    await event(c,'NotificationRequested',id,{});
   });
   return;
  }
  await transaction(async c => {
   await c.query(`INSERT INTO vendor_receipts(vendor_key,channel,delivered_at)
    VALUES($1,$2,now()) ON CONFLICT DO NOTHING`,[n.vendor_key,n.channel]);
   await c.query("UPDATE notifications SET status='delivered' WHERE id=$1",[n.id]);
   await event(c,'NotificationDelivered',n.applicant_id,{channel:n.channel,topic:n.topic});
  });
 }
}, { connection:redis, concurrency:5, stalledInterval:5000, lockDuration:15000, limiter:role==="notify"?{max:100,duration:1000}:undefined });

worker.on('failed',(job,error)=>console.error('Job failed',job?.id,error));
} else {
 let busy=false;
 setInterval(async () => {
 if(busy)return;
 busy=true;
 try {
  const pending=await db.query(`SELECT * FROM outbox WHERE delivered_at IS NULL AND (type<>'ResultRevisionReady' OR (payload->>'releaseAt')::timestamptz<=COALESCE((SELECT "current_time" FROM clock WHERE id=1),now())) ORDER BY (type='PhotoChanged') DESC,id LIMIT 100`);
  const delivered=[];
  for (const row of pending.rows) {
   if(row.type==='ResultRevisionReady'){
    if(new Date(row.payload.releaseAt)>await now())continue;
    await enqueue('publish',row.aggregate_id,row.payload);
   }
   if(row.type==='NotificationRequested') await enqueue('notify',row.aggregate_id,{notificationId:row.aggregate_id});
   if (row.type==='AllocationChanged' || row.type==='PhotoChanged')
    await enqueue('card',`${row.aggregate_id}-${row.payload.revision}`,{applicantId:row.aggregate_id,revision:row.payload.revision,reissue:row.payload.reissue},row.type==='PhotoChanged'||row.payload.reissue?1:10);
   if (row.type==='SheetUploaded' || row.type==='AnswerKeyPublished' || row.type==='AttendanceObserved') {
    const sheets=row.type==='AnswerKeyPublished' ? (await db.query('SELECT id FROM sheets WHERE shift=$1',[row.payload.shift])).rows : [{id:row.aggregate_id}];
    for (const sheet of sheets) await enqueue('score',`${sheet.id}-event-${row.id}`,{sheetId:sheet.id});
   }
   delivered.push(row.id);
  }
  if(delivered.length)await db.query('UPDATE outbox SET delivered_at=now() WHERE id=ANY($1::bigint[])',[delivered]);
 } catch(error) { console.error('Outbox dispatch failed',error); }
 finally {busy=false;}
},200);
}
console.log('Worker ready');
