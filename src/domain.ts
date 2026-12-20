export type Candidate = { id: string; district_preferences: string[]; applied_at: string; needs_ground_floor: boolean; needs_scribe: boolean };
export type Seat = { centre_id: string; district: string; shift: number; capacity: number; ground_floor_capacity: number; cancelled?: boolean };
export type Assignment = { applicant_id: string; centre_id: string; shift: number; ground_floor: boolean };

export function allocate(candidates: Candidate[], seats: Seat[], retained: Assignment[] = []): Assignment[] {
 const available = seats.filter(s => !s.cancelled).map(s => ({ ...s, used: 0, groundUsed: 0 }))
  .sort((a,b)=>a.shift-b.shift || a.centre_id.localeCompare(b.centre_id));
 const districts=[...new Set(available.map(s=>s.district))].sort();
 const pools=new Map(districts.map(d=>[d,available.filter(s=>s.district===d)]));
 const cursors=new Map(districts.map(d=>[d,{general:0,ground:0}]));
 const slots=new Map(available.map(s=>[s.centre_id+'-'+s.shift,s]));
 const assigned = new Map<string, Assignment>();
 for (const old of retained) {
  const seat = slots.get(old.centre_id+'-'+old.shift);
  if (!seat) continue;
  seat.used++; if (old.ground_floor) seat.groundUsed++;
  if (seat.used > seat.capacity || seat.groundUsed > seat.ground_floor_capacity) throw Error('Retained allocation exceeds capacity');
  assigned.set(old.applicant_id, old);
 }
 // Parse each timestamp once, including offsets. Sort indices to avoid copying candidate objects.
 const pending=candidates.filter(c=>!assigned.has(c.id));
 const times=Float64Array.from(pending,c=>new Date(c.applied_at).valueOf());
 const accessible=Uint8Array.from(pending,c=>Number(c.needs_ground_floor || c.needs_scribe));
 const ordered=Uint32Array.from(pending,(_,i)=>i);
 ordered.sort((a,b)=>accessible[b]-accessible[a] || times[a]-times[b] || pending[a].id.localeCompare(pending[b].id));
 for (const index of ordered) {
  const person=pending[index];
  const ground = person.needs_ground_floor || person.needs_scribe;
  let seat:typeof available[number]|undefined;
  const prefs=person.district_preferences;
  for (let i=0;i<prefs.length+districts.length;i++) {
   const district=i<prefs.length?prefs[i]:districts[i-prefs.length];
   const list=pools.get(district); const cursor=cursors.get(district);
   if (!list || !cursor) continue;
   const kind=ground?'ground':'general';
   while (cursor[kind]<list.length && (list[cursor[kind]].used>=list[cursor[kind]].capacity ||
    (ground && list[cursor[kind]].groundUsed>=list[cursor[kind]].ground_floor_capacity))) cursor[kind]++;
   if (cursor[kind]<list.length) { seat=list[cursor[kind]]; break; }
  }
  if (!seat) throw Error(`Insufficient accessible capacity for ${person.id}`);
  seat.used++; if (ground) seat.groundUsed++;
  assigned.set(person.id, { applicant_id: person.id, centre_id: seat.centre_id, shift: seat.shift, ground_floor: ground });
 }
 return [...assigned.values()].sort((a,b) => a.applicant_id.localeCompare(b.applicant_id));
}

export type Answer = string | string[] | null;
export function score(answers: (string|null)[], key: Answer[]) {
 let raw = 0, wrong = 0;
 for (let i=0;i<key.length;i++) {
  if (key[i] === null) { raw += 1; continue; }
  if (!answers[i]) continue;
  if ((Array.isArray(key[i]) ? key[i] as string[] : [key[i] as string]).includes(answers[i]!)) raw += 1;
  else { raw -= 0.25; wrong++; }
 }
 return { raw, wrong };
}
export function normalise(raw: number, shiftMean: number, shiftSd: number, overallMean: number, overallSd: number) {
 if (shiftSd === 0) return Number(overallMean.toFixed(2));
 return Number((((raw-shiftMean)/shiftSd)*overallSd+overallMean).toFixed(2));
}
export function stats(values: number[]) {
 const mean = values.reduce((a,b)=>a+b,0)/values.length;
 return { mean, sd: Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length) };
}
