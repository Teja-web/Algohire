import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Role = 'candidate-1' | 'board' | 'finance' | 'reviewer' | 'department-1';
type Row = Record<string, unknown>;
const roles: { id: Role; label: string }[] = [
  { id: 'candidate-1', label: 'Candidate 1' }, { id: 'board', label: 'Board' },
  { id: 'finance', label: 'Finance' }, { id: 'reviewer', label: 'Reviewer' },
  { id: 'department-1', label: 'Department 1' },
];
const copy: Record<Role, [string, string, string, string]> = {
  'candidate-1': ['Candidate portal', 'Your exam journey, beautifully clear.', 'Track your admit card. See your published result. Know exactly where you stand.', 'Your exam desk'],
  board: ['Board workspace', 'Every moving part, in view.', 'See admit card progress and the worker queues that keep the exam moving.', 'Operations overview'],
  finance: ['Finance workspace', 'Every payment, accounted for.', 'Review payment records and totals across the exam.', 'Payment overview'],
  reviewer: ['Review workspace', 'Decisions with a clear record.', 'Review answer key objections and their status.', 'Objection records'],
  'department-1': ['Department workspace', 'Published results, with a history.', 'View released revisions and the reasons behind them.', 'Released revisions'],
};
function display(value: unknown) { return value == null || value === '' ? '—' : String(value); }
function label(value: string) { return value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase()); }
function Table({ rows }: { rows: Row[] }) {
  if (!rows.length) return <p className="empty">No records available yet.</p>;
  const columns = Object.keys(rows[0]);
  return <div className="table-wrap"><table><thead><tr>{columns.map(column => <th key={column}>{label(column)}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{columns.map(column => <td key={column}>{display(row[column])}</td>)}</tr>)}</tbody></table></div>;
}
function App() {
  const [role, setRole] = useState<Role>('candidate-1');
  const [status, setStatus] = useState<Row | null>(null);
  const [result, setResult] = useState<Row | null>(null);
  const [history, setHistory] = useState<Row[] | null>(null);
  const [records, setRecords] = useState<Row[] | null>(null);
  const [jobs, setJobs] = useState<Row | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [isError, setIsError] = useState(false);
  const [eyebrow, headline, description, section] = copy[role];
  function switchRole(next: Role) {
    setRole(next); setStatus(null); setResult(null); setHistory(null); setRecords(null); setJobs(null); setNotice('');
  }
  async function load(path: string, key: string, update: (value: any) => void) {
    setBusy(key); setNotice(''); setIsError(false);
    try {
      const response = await fetch(path, { headers: { 'x-demo-user': role } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to load records.');
      update(data);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); setIsError(true); }
    finally { setBusy(''); }
  }
  async function download() {
    setBusy('download'); setNotice(''); setIsError(false);
    try {
      const response = await fetch('/admit/' + role + '/download', { headers: { 'x-demo-user': role } });
      if (response.status === 202) { setNotice('Your PDF is still being generated. Please try again shortly.'); return; }
      if (!response.ok) { const data = await response.json(); throw new Error(data.error || 'Download failed.'); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url; link.download = 'admit-' + role + '.pdf'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('Your admit card download has started.');
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); setIsError(true); }
    finally { setBusy(''); }
  }
  return <div className="site">
    <div className="ribbon"><span>PARIKSHAHUB <b>✳</b> EXAM OPERATIONS</span><span>LOCAL DEMONSTRATION · FICTIONAL DATA</span></div>
    <header><a className="brand" href="#top"><span className="brand-icon">P<span>.</span></span><span>pariksha<em>hub</em></span></a><div className="header-side"><span>Saptagiri State Recruitment Board</span><label>Viewing as <select value={role} onChange={event => switchRole(event.target.value as Role)}>{roles.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label></div></header>
    <main id="top">
      <section className="hero"><div className="hero-copy"><p className="eyebrow"><span className="line"/> {eyebrow} / 01</p><h1>{headline}</h1><p className="hero-desc">{description}</p><a className="hero-link" href="#workspace">Explore your workspace <span>↗</span></a></div><div className="hero-art" aria-hidden="true"><div className="orbit orbit-a"/><div className="orbit orbit-b"/><div className="orbit orbit-c"/><div className="orb">PH<span>•</span></div><i className="spark">✳</i><small>A BETTER EXAM JOURNEY</small></div><div className="hero-foot"><span>APPLICATION ↗ ALLOCATION ↗ RESULTS</span><span>01 / 04</span></div></section>
      <section className="workspace" id="workspace"><div className="section-head"><div><p>THE WORKSPACE — {role === 'candidate-1' ? 'CANDIDATE' : 'OPERATIONS'}</p><h2>{section}<span>.</span></h2></div><span>01 — 02</span></div>
        {notice && <div role="status" className={'notice ' + (isError ? 'error' : '')}>{notice}</div>}
        {role === 'candidate-1' ? <div className="cards">
          <article className="card"><div className="card-top"><span>01 / ADMIT CARD</span><span>↗</span></div><div className="card-icon">▧</div><h3>Your admit card</h3><p>Check your card status, then download the latest PDF for exam day.</p><div className="actions"><button disabled={!!busy} onClick={() => load('/admit/' + role + '/status', 'status', setStatus)}>{busy === 'status' ? 'Checking…' : 'Check status'} ↗</button><button className="text-button" disabled={!!busy} onClick={download}>{busy === 'download' ? 'Preparing…' : 'Download PDF'} ↓</button></div>{status && <div className="data-inline"><small>CURRENT STATUS</small><strong>{label(display(status.status))}</strong>{status.revision != null && <span>Revision {display(status.revision)}</span>}</div>}</article>
          <article className="card card-green"><div className="card-top"><span>02 / RESULTS</span><span>✳</span></div><div className="card-icon">◈</div><h3>Your result</h3><p>Find your published marks and rank, including every released revision.</p><div className="actions"><button disabled={!!busy} onClick={() => load('/results/' + role, 'result', setResult)}>{busy === 'result' ? 'Loading…' : 'View result'} ↗</button><button className="text-button" disabled={!!busy} onClick={() => load('/results/' + role + '/history', 'history', setHistory)}>{busy === 'history' ? 'Loading…' : 'Revision history'} ↗</button></div>{result && <div className="score-grid"><div><small>Normalised score</small><strong>{display(result.normalised)}</strong></div><div><small>Rank</small><strong>#{display(result.rank)}</strong></div><div><small>Raw score</small><strong>{display(result.raw)}</strong></div><div><small>Revision</small><strong>{display(result.revision)}</strong></div>{Boolean(result.reason) && <p>Reason: {display(result.reason)}</p>}</div>}{history && <div className="history"><small>PUBLISHED REVISIONS</small><Table rows={history}/></div>}</article>
        </div> : <div className="operations"><div className="operation-head"><div><small>LIVE RECORDS / {role.toUpperCase()}</small><h3>{role === 'board' ? 'Admit card pipeline' : role === 'finance' ? 'Payment records' : role === 'reviewer' ? 'Answer key objections' : 'Result revisions'}</h3><p>{role === 'board' ? 'Current card counts by status.' : role === 'finance' ? 'Payment counts and totals by status.' : role === 'reviewer' ? 'Objection records available to reviewers.' : 'Released revisions available to this department.'}</p></div><div className="actions"><button disabled={!!busy} onClick={() => load('/dashboard', 'records', setRecords)}>{busy === 'records' ? 'Refreshing…' : 'Refresh records'} ↗</button>{role === 'board' && <button className="outline" disabled={!!busy} onClick={() => load('/jobs', 'jobs', setJobs)}>{busy === 'jobs' ? 'Loading…' : 'Worker queues'} ↗</button>}</div></div>{records ? <Table rows={records}/> : <div className="placeholder"><span>✳</span><p>Choose <strong>Refresh records</strong> to load the latest data.</p></div>}{jobs && <div className="queue"><h4>Worker queues</h4><Table rows={Object.entries(jobs).map(([queue, counts]) => ({ queue, ...(counts as Row) }))}/></div>}</div>}
      </section>
      <section className="statement"><small>BUILT FOR CLARITY / 02</small><div><strong>One journey.<br/><em>Every step visible.</em></strong><p>From application through published results, each role gets a focused view of the records that matter.</p></div><span>✳</span></section>
    </main><footer><div className="footer-brand">pariksha<em>hub</em><b>.</b></div><div>Saptagiri State Recruitment Board<small>Local demonstration · Fictional identities and data only</small></div><a href="#top">BACK TO TOP ↑</a></footer>
  </div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
