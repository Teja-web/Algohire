import { Worker } from 'bullmq';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { score } from './domain.js';
import { bucket, db, ensureBucket, enqueue, event, jobs, objects, redis, transaction } from './infra.js';

await ensureBucket();
const worker = new Worker('pariksha',async job => {
 if (job.name === 'card') {
  const {applicantId,revision}=job.data;
  const q=await db.query(`SELECT a.name,a.photo_url,x.centre_id,x.shift,c.status
   FROM applicants a JOIN allocations x ON x.applicant_id=a.id JOIN cards c ON c.applicant_id=a.id
   WHERE a.id=$1 AND c.revision=$2`,[applicantId,revision]);
  if (!q.rowCount || q.rows[0].status==='invalid') return;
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
   if (updated.rowCount) await event(c,'CardReady',applicantId,{revision});
  });
 }
 if (job.name === 'score') {
  const q=await db.query(`SELECT s.*,a.present FROM sheets s LEFT JOIN attendance a ON a.applicant_id=s.applicant_id WHERE s.id=$1`,[job.data.sheetId]);
  if (!q.rowCount) return; const sheet=q.rows[0];
  if (sheet.present!==true) { await db.query("UPDATE sheets SET status=$1 WHERE id=$2",[sheet.present===false?'flagged_absent':'awaiting_attendance',sheet.id]); return; }
  const k=await db.query("SELECT version,answers FROM answer_keys WHERE shift=$1 AND status='final' ORDER BY version DESC LIMIT 1",[sheet.shift]);
  if (!k.rowCount) return;
  const mark=score(sheet.answers,k.rows[0].answers);
  await transaction(async c => {
   const inserted=await c.query(`INSERT INTO scores(applicant_id,key_version,sheet_id,raw,wrong) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT DO NOTHING RETURNING applicant_id`,[sheet.applicant_id,k.rows[0].version,sheet.id,mark.raw,mark.wrong]);
   if (inserted.rowCount) await event(c,'SheetScored',sheet.applicant_id,{sheetId:sheet.id,keyVersion:k.rows[0].version,...mark});
  });
 }
 if (job.name === 'notify') {
  const q=await db.query('SELECT * FROM notifications WHERE id=$1',[job.data.notificationId]);
  if (!q.rowCount || q.rows[0].status==='delivered') return;
  const n=q.rows[0];
  await transaction(async c => {
   await c.query(`INSERT INTO vendor_receipts(vendor_key,channel,delivered_at)
    VALUES($1,$2,now()) ON CONFLICT DO NOTHING`,[n.vendor_key,n.channel]);
   await c.query("UPDATE notifications SET status='delivered' WHERE id=$1",[n.id]);
   await event(c,'NotificationDelivered',n.applicant_id,{channel:n.channel,topic:n.topic});
  });
 }
}, { connection:redis, concurrency:5 });

worker.on('failed',(job,error)=>console.error('Job failed',job?.id,error));
setInterval(async () => {
 try {
  const pending=await db.query('SELECT * FROM outbox WHERE delivered_at IS NULL ORDER BY id LIMIT 100');
  for (const row of pending.rows) {
   if (row.type==='AllocationChanged' || row.type==='PhotoChanged')
    await enqueue('card',`${row.aggregate_id}-${row.payload.revision}`,{applicantId:row.aggregate_id,revision:row.payload.revision},row.type==='PhotoChanged'?1:10);
   if (row.type==='SheetUploaded' || row.type==='AnswerKeyPublished' || row.type==='AttendanceObserved') {
    const sheets=row.type==='AnswerKeyPublished' ? (await db.query('SELECT id FROM sheets WHERE shift=$1',[row.payload.shift])).rows : [{id:row.aggregate_id}];
    for (const sheet of sheets) await enqueue('score',`${sheet.id}-event-${row.id}`,{sheetId:sheet.id});
   }
   await db.query('UPDATE outbox SET delivered_at=now() WHERE id=$1',[row.id]);
  }
 } catch(error) { console.error('Outbox dispatch failed',error); }
},1000);
console.log('Worker ready');
