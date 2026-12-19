import assert from 'node:assert/strict';
const base=process.env.API_URL ?? 'http://localhost:3000';
const scenario=process.argv[2] ?? 'payment';
async function call(path:string,method='GET',body?:object,user='board') {
 const response=await fetch(base+path,{method,headers:{'content-type':'application/json','x-demo-user':user},body:body?JSON.stringify(body):undefined});
 const result=await response.json();
 if (!response.ok) throw Error(`${path}: ${response.status} ${JSON.stringify(result)}`);
 return result;
}
if (scenario==='payment') {
 const id=`scenario-payment-${process.env.SEED ?? '1'}`;
 try { await call('/applicants','POST',{id,name:'Payment Test',dob:'1999-01-01',preferences:['North','Central','South']},id); } catch(e) { if (!String(e).includes('duplicate key')) throw e; }
 const payment=await call('/payments','POST',{applicantId:id},id);
 await call('/simulator/gateway/callback','POST',{key:payment.gateway_key,success:true});
 await call('/simulator/gateway/callback','POST',{key:payment.gateway_key,success:true});
 const again=await call('/payments','POST',{applicantId:id},id);
 assert.equal(again.id,payment.id); assert.equal(again.status,'paid');
 console.log('payment scenario passed');
} else if (scenario==='allocation') {
 const first=await call('/allocation/run','POST',{});
 const second=await call('/allocation/run','POST',{});
 assert.equal(second.changed,0); assert.equal(first.total,second.total);
 console.log('allocation scenario passed',first);
} else throw Error(`Unknown scenario ${scenario}; available: payment, allocation`);
