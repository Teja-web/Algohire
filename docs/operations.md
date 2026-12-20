# Operations

## Local deployment

Start Docker Desktop and run `docker compose up --build -d`. PostgreSQL migration and demo seeding precede the API and worker. `docker compose ps` and `docker compose logs -f app worker` show status. Use `docker compose up --scale card=3 -d` to add workers. Stop one worker with `docker compose stop card`; restore it with `docker compose start card`. Compose service scaling cannot individually target a replica by service name; use `docker ps` and `docker kill <container>` for a worker-kill exercise.

The current stack is a local demonstration. No public deployment, domain, TLS, secret manager, durable backups, or production authentication is configured. The assessment's live URL and role logins are therefore outstanding.

## Expected release operation

Admit release: complete allocation, inspect queued/failed card jobs, then open downloads. Result release: reconcile scanned sheets with the physical attendance and hub manifests, finalize keys, run scoring, check failures and counts, prepare a revision, then verify the release gate. The API requires every eligible candidate to have an allocation and attendance, every present candidate to have a sheet, and every present sheet to be scored with a final key. Physical hub manifest reconciliation is not implemented, so this remains unsuitable for real results.

Monitor PostgreSQL transaction errors, outbox age, BullMQ waiting/failed counts, MinIO object errors, card generation latency, scoring throughput, and result endpoint latency. Alerts should fire on outbox lag, failed jobs, unexpected result changes, storage errors, and notification backlog. No automated monitoring or alerting is included yet.

## Capacity and cost

Local Docker measurements with the scoring worker stopped, 20 results and repeated reads of candidate-1 follow.

| Requests | Concurrency | Requests/s | p50 ms | p95 ms | Failures |
|---|---|---|---|---|---|
| 500 | 25 | 874 | 18 | 99 | 0 |
| 2,000 | 100 | 1,094 | 72 | 212 | 0 |

Four times the concurrency raised throughput by only 25% while p95 more than doubled. These short runs do not establish sustained capacity across many candidates. The first 20-card run took 18.86 seconds including worker loss and recovery. SMS alone at 100/s takes 150 minutes for 900,000 recipients. Meeting 30 minutes requires at least 500/s across channels. Current fallback cannot meet that target.

An earlier isolated verification run with scoring stopped returned all 2,500 requests successfully. At concurrency 25 it served 304 requests/s with p95 of 197 ms. At concurrency 100 it served 487 requests/s with p95 of 521 ms. This is below the first-hour average of 556 requests/s required for two million lookups. The variation from earlier measurements warrants sustained testing with varied IDs on deployment hardware. The 20-card crash and recovery test took 19.19 seconds. Two allocation passes for 900,000 candidates took 14.32 seconds in Docker, excluding database writes.

The photo retry regression run served 436 requests/s at concurrency 25 and 1,598 requests/s at concurrency 100 with no errors across 2,500 reads of the same result. The in-memory allocation benchmark took 3.81 seconds for two passes. These short measurements vary with local resource contention.

Public hosting and vendor pricing are undecided. An illustrative monthly budget assumes two $30 compute instances, $40 for PostgreSQL, $15 Redis and $10 storage, or $125 before network traffic and messaging. This is a planning assumption without a provider quote. LocalStack persistence across container recreation is unverified. Back up the bucket separately.
