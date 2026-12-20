import express from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { allocate, type Candidate, type Seat } from './domain.js';
import { bucket, db, enqueue, ensureBucket, event, jobs, objects, transaction } from './infra.js';

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use((req,res,next) => { res.setHeader('x-correlation-id', req.header('x-correlation-id') ?? randomUUID()); next(); });
const asyncRoute = (fn: (req: express.Request,res: express.Response) => Promise<unknown>) =>
 (req: express.Request,res: express.Response,next: express.NextFunction) => { Promise.resolve(fn(req,res)).catch(next); };
function actor(req: express.Request) { return req.header('x-demo-user') ?? ''; }
function requireRole(req: express.Request, role: string) { if (actor(req) !== role) throw Object.assign(Error('Forbidden'), { status: 403 }); }
function requireCandidate(req: express.Request, id: string) { if (actor(req) !== id && actor(req) !== 'board') throw Object.assign(Error('Forbidden'), { status: 403 }); }
async function storePhoto(id:string,dataUri:string) {
 const match=/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUri);
 if (!match) throw Object.assign(Error('Photo must be a PNG or JPEG data URI'),{status:400});
 const bytes=Buffer.from(match[2],'base64');
 if (!bytes.length || bytes.length>2_000_000) throw Object.assign(Error('Photo must be 1 byte to 2 MB'),{status:400});
 const checksum=createHash('sha256').update(bytes).digest('hex'); const key=`photos/${id}/${checksum}.${match[1]}`;
 await objects.putObject(bucket,key,bytes); return key;
}

app.get('/dashboard',asyncRoute(async(req,res)=>{
 const queries:Record<string,string>={
  finance:"SELECT status,count(*) AS payments,sum(amount) AS amount FROM payments GROUP BY status",
  reviewer:"SELECT id,shift,question,status FROM objections ORDER BY id LIMIT 100",
  'department-1':`SELECT id AS revision,reason,release_at FROM result_revisions WHERE status='ready'
   AND release_at<=COALESCE((SELECT "current_time" FROM clock WHERE id=1),now()) ORDER BY id DESC`,
  board:"SELECT status,count(*) AS cards FROM cards GROUP BY status"
 };
 const role=actor(req);
 if(!Object.hasOwn(queries,role))return res.sendStatus(403);
 res.json((await db.query(queries[role])).rows);
}));
app.get('/health', (_req,res) => res.json({ ok: true }));
app.post('/admin/clock', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const time = z.string().datetime().nullable().parse(req.body.time);
 await db.query('UPDATE clock SET "current_time"=$1 WHERE id=1',[time]); res.json({ time });
}));
app.post('/applicants', asyncRoute(async (req,res) => {
 const input = z.object({ id:z.string().min(1), name:z.string().min(1), dob:z.string(), photoData:z.string().optional(),
  preferences:z.array(z.string()).length(3), groundFloor:z.boolean().default(false), scribe:z.boolean().default(false), waiver:z.boolean().default(false) }).parse(req.body);
 if (actor(req) !== input.id && actor(req) !== 'board') throw Object.assign(Error('Forbidden'),{status:403});
 const photoKey=input.photoData ? await storePhoto(input.id,input.photoData) : '';
 await transaction(async c => {
  await c.query('INSERT INTO applicants(id,name,dob,photo_url,district_preferences,needs_ground_floor,needs_scribe,fee_waived,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
   [input.id,input.name,input.dob,photoKey,input.preferences,input.groundFloor,input.scribe,input.waiver,input.waiver?'eligible':'pending']);
  await event(c,'ApplicantCreated',input.id,input,req.header('x-correlation-id') ?? randomUUID());
 }); res.status(201).json({ id:input.id, fee:input.waiver?0:500 });
}));
app.post('/payments', asyncRoute(async (req,res) => {
 const input = z.object({ applicantId:z.string(), purpose:z.string().default('exam') }).parse(req.body);
 requireCandidate(req,input.applicantId);
 const id = `${input.applicantId}:${input.purpose}`;
 const result = await db.query(`INSERT INTO payments(id,applicant_id,purpose,gateway_key,amount)
  SELECT $1,id,$2,$1,CASE WHEN fee_waived AND $2='exam' THEN 0 WHEN $2='exam' THEN 500 ELSE 100 END FROM applicants WHERE id=$3
  ON CONFLICT(applicant_id,purpose) DO UPDATE SET id=payments.id RETURNING *`,[id,input.purpose,input.applicantId]);
 if (!result.rowCount) return res.status(404).json({error:'Applicant not found'});
 res.json(result.rows[0]);
}));
app.post('/simulator/gateway/callback', asyncRoute(async (req,res) => {
 const input = z.object({ key:z.string(), success:z.boolean() }).parse(req.body);
 const p = await transaction(async c => {
  const found = await c.query('SELECT * FROM payments WHERE gateway_key=$1 FOR UPDATE',[input.key]);
  if (!found.rowCount) return null;
  const payment = found.rows[0];
  if (input.success && payment.status !== 'paid') {
   await c.query("UPDATE payments SET status='paid' WHERE id=$1",[payment.id]);
   if (payment.purpose === 'exam') await c.query("UPDATE applicants SET status='eligible' WHERE id=$1",[payment.applicant_id]);
   await event(c,'PaymentConfirmed',payment.id,{applicantId:payment.applicant_id,purpose:payment.purpose});
  }
  return { ...payment, status:input.success?'paid':payment.status };
 });
 if (!p) return res.status(404).json({error:'Payment not found'});
 res.json(p);
}));
app.post('/centres', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const input=z.object({id:z.string(),district:z.string(),capacity:z.number().int().positive(),groundFloorCapacity:z.number().int().nonnegative()}).parse(req.body);
 await transaction(async c => {
  await c.query('INSERT INTO centres(id,district,ground_floor_capacity) VALUES($1,$2,$3)',[input.id,input.district,input.groundFloorCapacity]);
  for (let shift=1;shift<=3;shift++) await c.query('INSERT INTO centre_shifts(centre_id,shift,capacity) VALUES($1,$2,$3)',[input.id,shift,input.capacity]);
  await event(c,'CentreCreated',input.id,input);
 }); res.status(201).json(input);
}));
app.post('/allocation/run', asyncRoute(async (req,res) => {
 requireRole(req,'board');
 const result = await transaction(async c => {
  await c.query('SELECT pg_advisory_xact_lock(164293)');
  const people = await c.query("SELECT id,district_preferences,applied_at,needs_ground_floor,needs_scribe FROM applicants WHERE status='eligible'");
  const slots = await c.query('SELECT cs.centre_id,c.district,cs.shift,cs.capacity,c.ground_floor_capacity,c.cancelled FROM centre_shifts cs JOIN centres c ON c.id=cs.centre_id');
  const old = await c.query('SELECT applicant_id,centre_id,shift,ground_floor FROM allocations a JOIN centres c ON c.id=a.centre_id WHERE NOT c.cancelled');
  const assignments = allocate(people.rows as Candidate[],slots.rows as Seat[],old.rows);
  // Retained seats are immutable. Only new and displaced applicants need writes.
  const retained=new Set(old.rows.map(r=>r.applicant_id));
  const changes=assignments.filter(a=>!retained.has(a.applicant_id));
  const changed=changes.length;
  for(let i=0;i<changed;i+=5000){
   const batch=JSON.stringify(changes.slice(i,i+5000));
   await c.query(`INSERT INTO allocations(applicant_id,centre_id,shift,ground_floor)
    SELECT * FROM jsonb_to_recordset($1) AS x(applicant_id text,centre_id text,shift int,ground_floor boolean)
    ON CONFLICT(applicant_id) DO UPDATE SET centre_id=excluded.centre_id,shift=excluded.shift,
     ground_floor=excluded.ground_floor,revision=allocations.revision+1`,[batch]);
   await c.query(`UPDATE cards SET status='invalid' WHERE status IN ('ready','queued')
    AND applicant_id IN (SELECT applicant_id FROM jsonb_to_recordset($1) AS x(applicant_id text))`,[batch]);
   await c.query(`WITH issued AS (
    INSERT INTO cards(applicant_id,revision)
    SELECT x.applicant_id,1+coalesce((SELECT max(revision) FROM cards WHERE applicant_id=x.applicant_id),0)
    FROM jsonb_to_recordset($1) AS x(applicant_id text)
    RETURNING applicant_id,revision)
    INSERT INTO outbox(type,aggregate_id,payload,correlation_id)
    SELECT 'AllocationChanged',i.applicant_id,to_jsonb(a)||jsonb_build_object('revision',i.revision,'reissue',a.revision>1),
      gen_random_uuid()::text FROM issued i JOIN allocations a USING(applicant_id)`,[batch]);
  }
  return { total:assignments.length,changed };
 });
 res.json(result);
}));
app.post('/centres/:id/cancel', asyncRoute(async (req,res) => {
 requireRole(req,'board'); await transaction(async c => {
  await c.query('SELECT pg_advisory_xact_lock(164293)');
  const result=await c.query('UPDATE centres SET cancelled=true WHERE id=$1 AND NOT cancelled',[req.params.id]);
  if(!result.rowCount){
   const centre=await c.query('SELECT 1 FROM centres WHERE id=$1',[req.params.id]);
   if(!centre.rowCount)throw Object.assign(Error('Centre not found'),{status:404});
   return;
  }
  await c.query(`UPDATE cards SET status='invalid' FROM allocations a
   WHERE cards.applicant_id=a.applicant_id AND a.centre_id=$1 AND cards.status IN ('ready','queued')`,[req.params.id]);
  await event(c,'CentreCancelled',req.params.id,{centreId:req.params.id});
 }); res.json({ cancelled:req.params.id, next:'Run /allocation/run to reallocate affected candidates' });
}));
app.patch('/applicants/:id/photo', asyncRoute(async (req,res) => {
 requireCandidate(req,req.params.id); const photo=await storePhoto(req.params.id,z.string().parse(req.body.photoData));
 const revision=await transaction(async c => {
  await c.query('SELECT pg_advisory_xact_lock_shared(164293)');
  const candidate=await c.query('SELECT photo_url FROM applicants WHERE id=$1 FOR UPDATE',[req.params.id]);
  if(!candidate.rowCount)throw Object.assign(Error('Applicant not found'),{status:404});
  if(candidate.rows[0].photo_url===photo){
   const current=await c.query("SELECT revision FROM cards WHERE applicant_id=$1 AND status IN ('ready','queued') ORDER BY revision DESC LIMIT 1",[req.params.id]);
   return current.rows[0]?.revision ?? null;
  }
  await c.query('UPDATE applicants SET photo_url=$1 WHERE id=$2',[photo,req.params.id]);
  const active=await c.query('SELECT 1 FROM allocations a JOIN centres c ON c.id=a.centre_id WHERE a.applicant_id=$1 AND NOT c.cancelled',[req.params.id]);
  if(!active.rowCount)return null;
  await c.query("UPDATE cards SET status='invalid' WHERE applicant_id=$1 AND status IN ('ready','queued')",[req.params.id]);
  const old=await c.query('SELECT COALESCE(MAX(revision),0)+1 AS revision FROM cards WHERE applicant_id=$1',[req.params.id]);
  await c.query('INSERT INTO cards(applicant_id,revision) VALUES($1,$2)',[req.params.id,old.rows[0].revision]);
  await event(c,'PhotoChanged',req.params.id,{revision:old.rows[0].revision}); return old.rows[0].revision;
 }); res.json({revision});
}));
app.get('/admit/:id/status', asyncRoute(async (req,res) => {
 requireCandidate(req,req.params.id);
 const q=await db.query('SELECT revision,status FROM cards WHERE applicant_id=$1 ORDER BY revision DESC LIMIT 1',[req.params.id]);
 res.json(q.rows[0] ?? {status:'not_allocated'});
}));
app.get('/admit/:id/download', asyncRoute(async (req,res) => {
 requireCandidate(req,req.params.id);
 const q=await db.query("SELECT object_key FROM cards WHERE applicant_id=$1 AND status='ready' ORDER BY revision DESC LIMIT 1",[req.params.id]);
 if (!q.rowCount) return res.status(202).json({status:'generating'});
 res.type('application/pdf'); (await objects.getObject(bucket,q.rows[0].object_key)).pipe(res);
}));
app.get('/qr/:id/:revision', asyncRoute(async (req,res) => {
 const q=await db.query('SELECT status FROM cards WHERE applicant_id=$1 AND revision=$2',[req.params.id,req.params.revision]);
 res.json({valid:q.rows[0]?.status==='ready'});
}));
app.post('/attendance', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const input=z.object({applicantId:z.string(),present:z.boolean(),observedAt:z.string().datetime(),sourceId:z.string()}).parse(req.body);
 await transaction(async c => {
  const changed=await c.query(`INSERT INTO attendance(applicant_id,present,observed_at,source_id) VALUES($1,$2,$3,$4)
   ON CONFLICT(applicant_id) DO UPDATE SET present=EXCLUDED.present,observed_at=EXCLUDED.observed_at,source_id=EXCLUDED.source_id
   WHERE attendance.observed_at < EXCLUDED.observed_at`,[input.applicantId,input.present,input.observedAt,input.sourceId]);
  if(changed.rowCount) await event(c,'AttendanceObserved',input.applicantId,input);
 }); res.json({ok:true});
}));
app.post('/batches/:id/sheets', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const input=z.object({hubId:z.string(),applicantId:z.string(),shift:z.number().int().min(1).max(3),answers:z.array(z.string().nullable()).length(150)}).parse(req.body);
 const data=Buffer.from(JSON.stringify(input.answers)); const checksum=createHash('sha256').update(data).digest('hex');
 const objectKey=`sheets/${input.applicantId}/${checksum}.json`;
 await objects.putObject(bucket,objectKey,data);
 const result=await transaction(async c => {
  await c.query('INSERT INTO batches(id,hub_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.params.id,input.hubId]);
  const inserted=await c.query(`INSERT INTO sheets(id,applicant_id,shift,batch_id,checksum,object_key,answers)
   VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
   [input.applicantId,input.applicantId,input.shift,req.params.id,checksum,objectKey,JSON.stringify(input.answers)]);
  if (!inserted.rowCount) {
   const existing=await c.query('SELECT checksum,shift FROM sheets WHERE applicant_id=$1',[input.applicantId]);
   if(existing.rows[0].checksum!==checksum || existing.rows[0].shift!==input.shift)
    throw Object.assign(Error('Conflicting sheet'),{status:409});
  }
  if (inserted.rowCount) await event(c,'SheetUploaded',input.applicantId,{shift:input.shift,checksum});
  return {accepted:Boolean(inserted.rowCount),checksum};
 }); res.json(result);
}));
app.post('/keys/:shift', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const shift=Number(req.params.shift);
 const input=z.object({answers:z.array(z.union([z.string(),z.array(z.string()),z.null()])).length(150),status:z.enum(['provisional','final'])}).parse(req.body);
 const version=await transaction(async c => {
  await c.query('SELECT pg_advisory_xact_lock(164294)');
  const v=await c.query('SELECT COALESCE(MAX(version),0)+1 AS version FROM answer_keys WHERE shift=$1',[shift]);
  await c.query('INSERT INTO answer_keys(shift,version,answers,status) VALUES($1,$2,$3,$4)',[shift,v.rows[0].version,JSON.stringify(input.answers),input.status]);
  await event(c,'AnswerKeyPublished',String(shift),{shift,version:v.rows[0].version,status:input.status});
  return v.rows[0].version;
 }); res.status(201).json({shift,version});
}));
app.post('/objections', asyncRoute(async (req,res) => {
 const input=z.object({id:z.string(),applicantId:z.string(),shift:z.number().int().min(1).max(3),question:z.number().int().min(1).max(150)}).parse(req.body);
 requireCandidate(req,input.applicantId);
 const paymentId=`${input.applicantId}:objection:${input.id}`;
 await transaction(async c => {
  await c.query("INSERT INTO payments(id,applicant_id,purpose,gateway_key,amount) VALUES($1,$2,$3,$1,100) ON CONFLICT DO NOTHING",
   [paymentId,input.applicantId,`objection:${input.id}`]);
  await c.query('INSERT INTO objections(id,applicant_id,shift,question,payment_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
   [input.id,input.applicantId,input.shift,input.question,paymentId]);
  await event(c,'ObjectionFiled',input.id,input);
 }); res.status(201).json({id:input.id,paymentId});
}));
app.post('/objections/:id/decision', asyncRoute(async (req,res) => {
 requireRole(req,'reviewer'); const upheld=z.boolean().parse(req.body.upheld);
 const result=await transaction(async c => {
  const q=await c.query('SELECT * FROM objections WHERE id=$1 FOR UPDATE',[req.params.id]);
  if (!q.rowCount) throw Object.assign(Error('Not found'),{status:404});
  const objection=q.rows[0];
  const payment=await c.query('SELECT status FROM payments WHERE id=$1',[objection.payment_id]);
  if (payment.rows[0]?.status!=='paid') throw Object.assign(Error('Objection fee not paid'),{status:409});
  if (objection.status!=='pending') return {status:objection.status};
  const status=upheld?'upheld':'rejected';
  await c.query('UPDATE objections SET status=$1 WHERE id=$2',[status,objection.id]);
  if (upheld) await c.query('INSERT INTO refunds(objection_id,gateway_key) VALUES($1,$2) ON CONFLICT DO NOTHING',[objection.id,`refund:${objection.id}`]);
  await event(c,'ObjectionDecided',objection.id,{status}); return {status};
 }); res.json(result);
}));
app.post('/simulator/gateway/refund-callback', asyncRoute(async (req,res) => {
 const key=z.string().parse(req.body.key);
 const q=await db.query("UPDATE refunds SET status='refunded' WHERE gateway_key=$1 RETURNING *",[key]);
 if (!q.rowCount) return res.status(404).json({error:'Refund not found'});
 res.json(q.rows[0]);
}));
app.post('/scoring/run', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const q=await db.query("SELECT s.id FROM sheets s JOIN answer_keys k ON k.shift=s.shift AND k.status='final' JOIN attendance a ON a.applicant_id=s.applicant_id WHERE a.present=true");
 for (const row of q.rows) await enqueue('score',row.id,{sheetId:row.id});
 res.json({queued:q.rowCount});
}));
app.post('/results/prepare', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const { prepareResults }=await import('./results.js');
 res.json(await prepareResults(req.body.reason ?? 'Initial result',new Date(req.body.releaseAt)));
}));
app.post('/results/:revision/rebuild', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const {rebuildResults}=await import('./results.js');
 res.json(await rebuildResults(Number(req.params.revision)));
}));
app.get('/results/:id', asyncRoute(async (req,res) => {
 requireCandidate(req,req.params.id);
 const q=await db.query(`SELECT r.*,v.reason FROM results r JOIN result_revisions v ON v.id=r.revision
  WHERE r.applicant_id=$1 AND v.status='ready' AND v.release_at<=COALESCE((SELECT "current_time" FROM clock WHERE id=1),now()) ORDER BY r.revision DESC LIMIT 1`,[req.params.id]);
 if (!q.rowCount) return res.status(404).json({error:'Result not available'});
 res.json(q.rows[0]);
}));
app.get('/results/:id/history', asyncRoute(async (req,res) => {
 requireCandidate(req,req.params.id); const q=await db.query(`SELECT r.*,v.reason FROM results r JOIN result_revisions v ON v.id=r.revision
  WHERE r.applicant_id=$1 AND v.status='ready' AND v.release_at<=COALESCE((SELECT "current_time" FROM clock WHERE id=1),now()) ORDER BY r.revision`,[req.params.id]);
 res.json(q.rows);
}));
app.get('/jobs', asyncRoute(async (req,res) => { requireRole(req,'board'); res.json(Object.fromEntries(await Promise.all([...jobs].map(async ([k,q])=>[k,await q.getJobCounts()])))); }));
app.post('/notifications/result/:revision', asyncRoute(async (req,res) => {
 requireRole(req,'board'); const revision=Number(req.params.revision);
 const q=await transaction(async c=>{
  const inserted=await c.query(`INSERT INTO notifications(id,applicant_id,channel,topic,vendor_key)
   SELECT 'result:'||r.revision||':'||r.applicant_id,r.applicant_id,'sms','result:'||r.revision,'result:'||r.revision||':'||r.applicant_id
   FROM results r JOIN result_revisions v ON r.revision=v.id WHERE r.revision=$1 AND v.status='ready'
   AND v.release_at<=COALESCE((SELECT "current_time" FROM clock WHERE id=1),now())
   ON CONFLICT DO NOTHING RETURNING id`,[revision]);
  for(const row of inserted.rows) await event(c,'NotificationRequested',row.id,{});
  return inserted;
 });
 res.json({queued:q.rowCount});
}));
app.get('/notifications/:id', asyncRoute(async (req,res) => {
 requireCandidate(req,req.params.id); const q=await db.query('SELECT channel,topic,status FROM notifications WHERE applicant_id=$1 ORDER BY topic,channel',[req.params.id]); res.json(q.rows);
}));
app.post('/simulator/vendor/receipt', asyncRoute(async (req,res) => {
 const key=z.string().parse(req.body.key);
 await transaction(async c => {
  await c.query('UPDATE vendor_receipts SET delivered_at=now(),dropped=false WHERE vendor_key=$1',[key]);
  await c.query("UPDATE notifications SET status='delivered' WHERE vendor_key=$1",[key]);
 }); res.json({key,status:'delivered'});
}));
app.use((error: Error & {status?:number},_req:express.Request,res:express.Response,_next:express.NextFunction) => {
 console.error(error); res.status(error.status ?? (error instanceof z.ZodError?400:500)).json({error:error.message});
});
await ensureBucket();
app.listen(3000,() => console.log('ParikshaHub API on 3000'));
