import express from 'express';
import {createHash,timingSafeEqual} from 'node:crypto';
import {once} from 'node:events';
const env=process.env;
for(const key of ['DATABASE_URL','REDIS_URL','DEPARTMENT_KEY','DEMO_PASSWORD','RENDER_EXTERNAL_URL']){
  if(!env[key]) throw Error('Missing '+key);
}
if(env.DEMO_PASSWORD.length<16) throw Error('Set a unique DEMO_PASSWORD of at least 16 characters');
env.PUBLIC_URL=env.RENDER_EXTERNAL_URL.replace(/\/$/,'');
env.API_URL='http://127.0.0.1:4200';
env.DEMO_SEED='on';
await import('../src/migrate.ts');
const {default:api}=await import('../src/server.ts');
const {db,redis}=await import('../src/infra.ts');
const {simulator}=await import('../src/simulator.ts');
const {runWorker}=await import('../src/worker.ts');
const {default:demo}=await import('../scripts/demo.ts');
await redis.ping();
const listen=async (app,port)=>once(app.listen(port,'127.0.0.1'),'listening');
await listen(api,4200);
await listen(simulator('vendor'),4201);
await listen(simulator('department'),4202);
await listen(simulator('gateway'),4203);
for(const name of ['notify','publish','card','score','dispatch']) runWorker(name);
await demo();
const ready=await db.query("SELECT 1 FROM cards c JOIN demo_files f ON f.name=c.object_key JOIN results r ON r.applicant_id=c.applicant_id WHERE c.applicant_id='candidate-1' AND c.status='ready' LIMIT 1");
if(!ready.rowCount) throw Error('Demo seed incomplete. Check deployment logs and database state.');
const site=express();
site.disable('x-powered-by');
site.get('/health',(_req,res)=>res.json({ok:true}));
const digest=v=>createHash('sha256').update(v).digest();
const auth=digest('Basic '+Buffer.from('demo:'+env.DEMO_PASSWORD).toString('base64'));
site.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  if(!timingSafeEqual(auth,digest(req.get('authorization')||''))){
    return res.set('WWW-Authenticate','Basic realm="ParikshaHub demo"').sendStatus(401);
  }
  if(!['GET','HEAD'].includes(req.method))return res.sendStatus(405);
  next();
});
site.use(express.static('public'));
site.get(['/dashboard','/jobs','/admit/candidate-1/status','/admit/candidate-1/download',
  '/results/candidate-1','/results/candidate-1/history','/qr/candidate-1/:revision'],(req,res,next)=>{
  if(!req.path.startsWith('/qr/') && !['candidate-1','board','finance','reviewer','department-1'].includes(req.get('x-demo-user')))return res.sendStatus(403);
  api(req,res,next);
});
site.listen(Number(env.PORT||10000),'0.0.0.0',()=>console.log('ParikshaHub demo ready'));
