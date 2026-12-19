import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

function App() {
 const [id,setId]=useState('candidate-1');
 const [status,setStatus]=useState('');
 const [result,setResult]=useState('');
 async function check(path:string, setter:(value:string)=>void) {
  try { const response=await fetch(path,{headers:{'x-demo-user':id}}); setter(JSON.stringify(await response.json(),null,2)); }
  catch(e) { setter(String(e)); }
 }
 async function download() {
  const response=await fetch(`/admit/${encodeURIComponent(id)}/download`,{headers:{'x-demo-user':id}});
  if (!response.ok) { setStatus(JSON.stringify(await response.json())); return; }
  const url=URL.createObjectURL(await response.blob()); const link=document.createElement('a'); link.href=url; link.download=`admit-${id}.pdf`; link.click(); URL.revokeObjectURL(url);
 }
 return <main><header><span>ParikshaHub</span><small>Saptagiri State Recruitment Board · Demo</small></header>
  <section className="hero"><p className="eyebrow">Candidate portal</p><h1>Your exam, from application to result.</h1>
   <p>Check your admit card and published result. Candidate details are visible only with the matching demo identity.</p></section>
  <section className="panel"><label>Candidate ID<input value={id} onChange={e=>setId(e.target.value)}/></label>
   <div className="grid"><article><h2>Admit card</h2><p>See whether your card is queued, ready, or awaiting allocation.</p>
    <button onClick={()=>check(`/admit/${encodeURIComponent(id)}/status`,setStatus)}>Check status</button>
    <button className="secondary" onClick={download}>Download PDF</button><pre>{status}</pre></article>
    <article><h2>Result</h2><p>Results appear when the board releases a completed revision.</p>
    <button onClick={()=>check(`/results/${encodeURIComponent(id)}`,setResult)}>View result</button>
    <button className="secondary" onClick={()=>check(`/results/${encodeURIComponent(id)}/history`,setResult)}>Revision history</button><pre>{result}</pre></article></div>
  </section><footer>Local demonstration · Fictional data only</footer></main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
