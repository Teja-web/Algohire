import assert from 'node:assert/strict';
import {createInterface} from 'node:readline/promises';
const url=new URL(process.argv[2]);
if(url.protocol!=='https:' || !url.hostname.endsWith('.onrender.com'))throw Error('Use your exact Render HTTPS URL');
const get=(path,headers={},method='GET')=>fetch(new URL(path,url.origin),{headers,method,redirect:'error',signal:AbortSignal.timeout(150000)});
assert.equal((await get('/health')).status,200,'Health failed');
assert.equal((await get('/')).status,401,'Expected password prompt');
const term=createInterface({input:process.stdin,output:process.stdout});
const pw=await term.question('Demo password (visible on this terminal): ');
term.close();
const headers={Authorization:'Basic '+Buffer.from('demo:'+pw).toString('base64'),'x-demo-user':'candidate-1'};
assert.equal((await get('/',headers)).status,200,'Check credentials');
assert.equal((await get('/admin/clock',headers,'POST')).status,405,'Write protection failed');
for(const path of ['/admit/candidate-1/status','/admit/candidate-1/download','/results/candidate-1','/results/candidate-1/history','/jobs','/dashboard']){
  if(path==='/jobs') headers['x-demo-user']='board';
  const result=await get(path,headers);
  assert.equal(result.status,200,path);
  if(path.endsWith('download'))assert.equal(Buffer.from(await result.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
  else assert.ok(await result.json());
  console.log('Passed',path);
}
