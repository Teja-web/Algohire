# Operations

## Local deployment

Start Docker Desktop and run `docker compose up --build -d`. PostgreSQL migration and demo seeding precede the API and worker. `docker compose ps` and `docker compose logs -f app worker` show status. Use `docker compose up --scale worker=3 -d` to add workers. Stop one worker with `docker compose stop worker`; restore it with `docker compose start worker`. Compose service scaling cannot individually target a replica by service name; use `docker ps` and `docker kill <container>` for a worker-kill exercise.

The current stack is a local demonstration. No public deployment, domain, TLS, secret manager, durable backups, or production authentication is configured. The assessment's live URL and role logins are therefore outstanding.

## Expected release operation

Admit release: complete allocation, inspect queued/failed card jobs, then open downloads. Result release: reconcile scanned sheets with the physical attendance and hub manifests, finalize keys, run scoring, check failures and counts, prepare a revision, then verify the release gate. The API requires every eligible candidate to have an allocation and attendance, every present candidate to have a sheet, and every present sheet to be scored with a final key. Physical hub manifest reconciliation is not implemented, so this remains unsuitable for real results.

Monitor PostgreSQL transaction errors, outbox age, BullMQ waiting/failed counts, MinIO object errors, card generation latency, scoring throughput, and result endpoint latency. Alerts should fire on outbox lag, failed jobs, unexpected result changes, storage errors, and notification backlog. No automated monitoring or alerting is included yet.

## Capacity and cost

The included load command issues a small configurable number of result lookups and prints throughput plus p50/p95 latency. It has not been run against a live Compose stack in this environment. There are no defensible admit-card release or result-day capacity numbers or monthly cloud-cost estimate yet. Collect these after selecting and measuring a public deployment; storage, egress, database capacity, and SMS/WhatsApp charges will dominate cost.
