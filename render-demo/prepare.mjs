// Only change the staged Docker image. Fail if upstream entry points have changed.
import {readFileSync, writeFileSync} from 'node:fs';
if (process.cwd() !== '/app' && !process.env.KIT_TEST) throw Error('Run inside the demo Docker build only');
function edit(file, changes, end='') {
  let s=readFileSync(file,'utf8');
  for(const [a,b] of changes) {
    let next=s.replace(a,b);
    if(next===s) throw Error('Check upstream change in '+file+': '+a);
    s=next;
  }
  writeFileSync(file,s+'\n'+end+'\n');
}
edit('src/infra.ts',[
  ["import * as Minio from 'minio';","import {Readable} from 'node:stream';"],
  [/export const objects =[\s\S]*?(?=export async function now)/,`
export const bucket='pariksha';
export async function ensureBucket(){
  await db.query('CREATE TABLE IF NOT EXISTS demo_files (name text PRIMARY KEY, bytes bytea NOT NULL)');
}
export const objects={
  async putObject(_bucket:string,key:string,bytes:Buffer) {
    await db.query('INSERT INTO demo_files(name,bytes) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET bytes=EXCLUDED.bytes',[key,bytes]);
  },
  async getObject(_bucket:string,key:string) {
    const r=await db.query('SELECT bytes FROM demo_files WHERE name=$1',[key]);
    if(!r.rowCount) throw Error('Demo file missing');
    return Readable.from([r.rows[0].bytes]);
  }
};
`]
]);
edit('src/server.ts',[[/app\.listen\(3000,[^\n]+/,'export default app;']]);
edit('src/worker.ts',[
  [/const role=process\.env\.ROLE[^\n]+/,"export function runWorker(role:string) {"],
  ['http://vendor:3000','http://127.0.0.1:4201'],
  ['http://department:3000','http://127.0.0.1:4202'],
  ['concurrency:5','concurrency:1']
],'}');
edit('src/simulator.ts',[
  ['const app=express();',"export function simulator(role:string){\nconst app=express();\nconst ledger=new Redis(process.env.REDIS_URL!,{keyPrefix:'sim:'+role+':' });"],
  [/process\.env\.ROLE/g,'role'],
  ['const ledger=new Redis(process.env.REDIS_URL!);',''],
  ['http://app:3000','http://127.0.0.1:4200'],
  ['app.listen(3000);','return app;\n}']
]);
edit('scripts/demo.ts',[[/demo\(\)\.then[^\n]+/,'export default demo;']]);
