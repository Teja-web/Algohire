import express from 'express';
import {Redis} from 'ioredis';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const app=express();
const ledger=new Redis(process.env.REDIS_URL!);
if(process.env.ROLE==='department'){
 app.post('/revisions',express.raw({type:'application/json'}),async(req,res)=>{
  const expected=createHmac('sha256',process.env.DEPARTMENT_KEY!).update(req.body).digest();
  const signature=Buffer.from(req.header('x-signature')??'','hex');
  if(signature.length!==expected.length||!timingSafeEqual(signature,expected))return res.sendStatus(403);
  const {revision}=JSON.parse(req.body.toString());
  await ledger.set('revision:'+revision,req.body,'NX');
  res.sendStatus(200);
 });
 app.get('/revisions/:id',async(req,res)=>res.send(await ledger.get('revision:'+req.params.id)));
}
app.use(express.json());
if(process.env.ROLE==='gateway'){
 app.post('/charge',async(req,res)=>{
  const {key,timeout}=req.body;
  const inserted=await ledger.set(key,'paid','NX');
  if(timeout) return res.status(504).end();
  res.json({inserted:!!inserted,status:await ledger.get(key)});
 });
 app.get('/status',async(req,res)=>res.json({status:await ledger.get(String(req.query.key))}));
 app.post('/callback',async(req,res)=>{
  const {key}=req.body;
  if(!await ledger.get(key)) return res.sendStatus(404);
  const r=await fetch('http://app:3000/simulator/gateway/callback',{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify({key,success:true})});
  res.status(r.status).send(await r.text());
 });
}else if(process.env.ROLE==='vendor'){
 app.post('/send',async(req,res)=>{
  const {channel,key}=req.body;
  const drop=channel==='sms' && createHash('sha256').update(key).digest().readUInt32BE(0)%100<Number(process.env.DROP_PERCENT??2);
  await ledger.set(key,drop?'lost':'sent','NX');
  res.json({delivered:(await ledger.get(key))==='sent'});
 });
}
app.listen(3000);
