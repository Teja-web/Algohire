import { normalise, stats } from './domain.js';
import { createHash } from 'node:crypto';
import { bucket, db, event, objects, transaction } from './infra.js';

type ResultRow={applicantId:string;sheetId:string;keyVersion:number;raw:number;normalised:number;rank:number};
async function writeProjection(c:import('pg').PoolClient,revision:number,rows:ResultRow[]){
 for(let i=0;i<rows.length;i+=5000){
  await c.query(`INSERT INTO results(revision,applicant_id,sheet_id,key_version,normalisation_version,raw,normalised,rank)
   SELECT $1,"applicantId","sheetId","keyVersion",$1,raw,normalised,rank
   FROM jsonb_to_recordset($2) AS r("applicantId" text,"sheetId" text,"keyVersion" int,raw numeric,normalised numeric,rank int)
   ON CONFLICT(revision,applicant_id) DO UPDATE SET sheet_id=excluded.sheet_id,key_version=excluded.key_version,
   normalisation_version=excluded.normalisation_version,raw=excluded.raw,normalised=excluded.normalised,rank=excluded.rank`,
   [revision,JSON.stringify(rows.slice(i,i+5000))]);
 }
}

export async function prepareResults(reason: string, releaseAt: Date) {
 if (!Number.isFinite(releaseAt.valueOf())) throw Error('Invalid release time');
 return transaction(async c => {
  await c.query('SELECT pg_advisory_xact_lock(164294)');
  const missing=await c.query(`SELECT a.id FROM applicants a
   LEFT JOIN allocations al ON al.applicant_id=a.id
   LEFT JOIN attendance att ON att.applicant_id=a.id
   LEFT JOIN sheets sh ON sh.applicant_id=a.id
   WHERE a.status='eligible' AND (al.applicant_id IS NULL OR att.applicant_id IS NULL OR (att.present AND sh.id IS NULL)) LIMIT 1`);
  if (missing.rowCount) throw Error(`Candidate ${missing.rows[0].id} lacks an allocation, attendance, or required sheet`);
  const incomplete=await c.query(`SELECT s.id FROM sheets s LEFT JOIN attendance a ON a.applicant_id=s.applicant_id
   LEFT JOIN LATERAL (SELECT version FROM answer_keys WHERE shift=s.shift AND status='final' ORDER BY version DESC LIMIT 1) k ON true
   LEFT JOIN scores sc ON sc.sheet_id=s.id AND sc.key_version=k.version
   WHERE a.present=true AND (k.version IS NULL OR sc.applicant_id IS NULL) LIMIT 1`);
  if (incomplete.rowCount) throw Error('Some eligible sheets are not scored against final keys');
  const count=await c.query(`SELECT COUNT(*)::int AS total FROM sheets s JOIN attendance a ON a.applicant_id=s.applicant_id WHERE a.present=true`);
  if (!count.rows[0].total) throw Error('No scored sheets');
  const scores=await c.query(`SELECT sc.applicant_id,sc.sheet_id,sc.key_version,sc.raw::float,sc.wrong,s.shift,a.dob
   FROM sheets s JOIN applicants a ON a.id=s.applicant_id
   LEFT JOIN attendance att ON att.applicant_id=s.applicant_id
   JOIN LATERAL (SELECT version FROM answer_keys WHERE shift=s.shift AND status='final' ORDER BY version DESC LIMIT 1) k ON true
   JOIN scores sc ON sc.sheet_id=s.id AND sc.key_version=k.version
   WHERE att.present=true`);
  const all=stats(scores.rows.map(r=>r.raw));
  const byShift=new Map<number,ReturnType<typeof stats>>();
  for (const shift of [1,2,3]) {
   const values=scores.rows.filter(r=>r.shift===shift).map(r=>r.raw);
   if (values.length) byShift.set(shift,stats(values));
  }
  const ranked=scores.rows.map(r=>({ ...r,normalised:normalise(r.raw,byShift.get(r.shift)!.mean,byShift.get(r.shift)!.sd,all.mean,all.sd) }))
   .sort((a,b)=>b.normalised-a.normalised || a.wrong-b.wrong || new Date(a.dob).valueOf()-new Date(b.dob).valueOf() || a.applicant_id.localeCompare(b.applicant_id));
  const v=await c.query('SELECT COALESCE(MAX(id),0)+1 AS id FROM result_revisions'); const revision=v.rows[0].id;
  const rows=ranked.map((r,i)=>({applicantId:r.applicant_id,sheetId:r.sheet_id,keyVersion:r.key_version,raw:r.raw,normalised:r.normalised,rank:i+1}));
  const snapshot=Buffer.from(JSON.stringify(rows));
  const hash=createHash('sha256').update(snapshot).digest('hex'); const key=`results/${revision}-${hash}.json`;
  await objects.putObject(bucket,key,snapshot);
  await c.query("INSERT INTO result_revisions(id,reason,release_at,status,snapshot_key,snapshot_hash) VALUES($1,$2,$3,'preparing',$4,$5)",[revision,reason,releaseAt,key,hash]);
  await writeProjection(c,revision,rows);
  await c.query("UPDATE result_revisions SET status='ready' WHERE id=$1",[revision]);
  await event(c,'ResultRevisionReady',String(revision),{revision,releaseAt:releaseAt.toISOString(),reason});
  return {revision,count:ranked.length};
 });
}

export async function rebuildResults(revision: number) {
 const v=await db.query('SELECT snapshot_key,snapshot_hash FROM result_revisions WHERE id=$1',[revision]);
 if (!v.rowCount || !v.rows[0].snapshot_key) throw Error('Snapshot unavailable');
 const chunks:Buffer[]=[];
 for await (const chunk of await objects.getObject(bucket,v.rows[0].snapshot_key)) chunks.push(Buffer.from(chunk));
 const data=Buffer.concat(chunks);
 if (createHash('sha256').update(data).digest('hex')!==v.rows[0].snapshot_hash) throw Error('Snapshot hash mismatch');
 const rows=JSON.parse(data.toString()) as ResultRow[];
 await transaction(async c => {
  await c.query('SELECT pg_advisory_xact_lock(164294)');
  await writeProjection(c,revision,rows);
 });
 const check=await db.query('SELECT COUNT(*)::int AS count FROM results WHERE revision=$1',[revision]);
 if (check.rows[0].count!==rows.length) throw Error('Rebuild row count mismatch');
 return {revision,count:rows.length,hash:v.rows[0].snapshot_hash};
}
