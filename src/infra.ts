import pg from 'pg';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import * as Minio from 'minio';
import { randomUUID } from 'node:crypto';

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://pariksha:pariksha@localhost:5432/pariksha' });
export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
export const jobs = new Map(['card','score','notify','publish'].map(name=>[name,new Queue(name,{connection:redis})]));
export const objects = new Minio.Client({
 endPoint: process.env.MINIO_ENDPOINT ?? 'localhost', port: Number(process.env.MINIO_PORT ?? 9000),
 useSSL: false, accessKey: process.env.MINIO_ACCESS_KEY ?? 'minioadmin', secretKey: process.env.MINIO_SECRET_KEY ?? 'minioadmin'
});
export const bucket = 'pariksha';
export async function ensureBucket() { if (!await objects.bucketExists(bucket)) try { await objects.makeBucket(bucket); } catch(e) { if (!await objects.bucketExists(bucket)) throw e; } }
export async function now(): Promise<Date> {
 const r = await db.query('SELECT COALESCE("current_time",now()) AS time FROM clock WHERE id=1');
 return new Date(r.rows[0].time);
}
export async function event(client: pg.PoolClient, type: string, aggregateId: string, payload: object, correlationId: string = randomUUID()) {
 await client.query('INSERT INTO outbox(type,aggregate_id,payload,correlation_id) VALUES($1,$2,$3,$4)', [type, aggregateId, payload, correlationId]);
}
export async function transaction<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
 const client = await db.connect();
 try { await client.query('BEGIN'); const value = await run(client); await client.query('COMMIT'); return value; }
 catch (error) { await client.query('ROLLBACK'); throw error; }
 finally { client.release(); }
}
export async function enqueue(name: string, id: string, data: object, priority = 10) {
 await jobs.get(name)!.add(name, data, { jobId: `${name}-${encodeURIComponent(id)}`, priority, attempts: name==="publish"?19:8,
  backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 1000 });
}
