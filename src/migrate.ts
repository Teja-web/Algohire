import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
await pool.query(`INSERT INTO applicants(id,name,dob,photo_url,district_preferences,fee_waived,status)
 VALUES('candidate-1','Demo Candidate','1999-04-02','',ARRAY['North','Central','South'],true,'eligible') ON CONFLICT DO NOTHING`);
await pool.query(`INSERT INTO centres(id,district,ground_floor_capacity) VALUES('centre-1','North',100) ON CONFLICT DO NOTHING`);
for (let shift=1;shift<=3;shift++) await pool.query(`INSERT INTO centre_shifts(centre_id,shift,capacity) VALUES('centre-1',$1,200) ON CONFLICT DO NOTHING`,[shift]);
console.log('Database ready');
await pool.end();
