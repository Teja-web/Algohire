# ParikshaHub solution and status

## Derived requirements and conflicts

The board needs an auditable path from application to selection, with retry-safe payments, accessible capacity-constrained allocations, versioned admit cards, durable sheet ingestion, answer-key revision, traceable scores, scheduled publication, and revision history. Candidates must see only their own private data. Operational work must continue across worker restarts.

Several statements need interpretation. A candidate has one seat **after successful allocation**, since they have none before that stage. An impossible capacity plan must fail without changing any allocation. Exact external message delivery cannot be proved when a vendor silently drops messages without receipts or idempotency support; this prototype's simulator treats acceptance as immediate delivery, so production delivery guarantees remain unimplemented. The result gate requires allocation and attendance for every eligible candidate, a sheet for every candidate marked present, and final-key scoring. It does not reconcile physical hub manifests, so the board must still verify those before a production release.

## Architecture

```mermaid
flowchart LR
  UI[React/Vite candidate UI] --> API[Express API]
  API --> PG[(PostgreSQL)]
  API --> RD[(Redis / BullMQ)]
  API --> S3[(LocalStack S3)]
  PG --> OB[Transactional outbox]
  OB --> WK[Worker]
  RD --> WK
  WK --> PG
  WK --> S3
```

The implementation currently has **one API process and one worker kind**, with PostgreSQL as the source of truth. This does **not** meet the brief's minimum of three independently owned services and two worker kinds. The outbox records events in the same transaction as domain state. The worker dispatches pending events to durable BullMQ jobs. Jobs are idempotent through unique database keys and stable job IDs. The worker handles card generation, scoring, and simulated notifications; scaling it duplicates all three functions together. A later split should create separate service schemas, consumers, and worker deployments.

## Decisions

1. PostgreSQL holds authoritative payments, allocations, key versions, scores, and result revisions. Unique constraints prevent duplicate payment records, seats per candidate, scores per key, and notification records. The current allocation run serializes with an advisory lock, then checks capacity in a deterministic pure function before writing.
2. Redis and BullMQ provide priority, retries, and worker concurrency. PostgreSQL outbox events survive a crash between a state change and job enqueue. Dead-letter inspection and recovery are still needed.
3. LocalStack S3 stores card PDFs, uploaded photos, and sheet payloads. Uploaded PNG/JPEG photos are embedded in cards. The demonstration sheet upload accepts one JSON sheet per request; resumable multipart upload and image OCR are not implemented.
4. Result revisions are immutable snapshots in PostgreSQL and S3; a release timestamp gates lookups. A missing result projection can be restored from a hash-checked S3 snapshot. Ranking uses normalised marks, fewer wrong answers, earlier birth date, then candidate ID for stable ordering. Zero variance within a shift maps to overall mean; this is an explicit fallback because the formula otherwise divides by zero.
5. Demo access uses `x-demo-user` only. It is not authentication and must be replaced before public deployment.

## Scenario status

| # | Status | Evidence / gap |
| --- | --- | --- |
| 1 | Partial | Duplicate success callback is idempotent; timeout/status query simulator and hour-late test absent. |
| 2 | Partial | Deterministic allocation and generated-input unit test. Pure 900,000-candidate benchmark passed in 3.24 seconds; no live database scenario run. |
| 3 | Partial | Cancellation and retained allocations exist; card reissue notification absent. |
| 4 | Partial | Card job is restart-safe in design; no worker-kill integration test. |
| 5 | Partial | Photo update queues priority card; no live test. |
| 6 | Partial | Status endpoint returns queue state; no concurrent load test. |
| 7 | Missing | Duplicates are ignored, but resumable uploads are absent. |
| 8 | Missing | OCR and human review queue absent. |
| 9 | Partial | Objection/payment/refund idempotency exists; 12,000-case test absent. |
| 10 | Partial | Key revision queues rescoring and result revision can be prepared; explanation and full test absent. |
| 11 | Partial | Stable scoring job keys and unique score keys; worker-kill test absent. |
| 12 | Partial | Release gate and result snapshots exist; no peak or scoring-stop test. |
| 13 | Missing | Simulator marks delivery immediately; no rate limit, silent drops, or fallback. |
| 14 | Partial | Numbered result revision exists; department notification absent. |
| 15 | Partial | Timestamp-ordered attendance and absent-sheet flag exist; no scenario test. |
| 16 | Missing | Corrupt image handling and alert absent. |
| 17 | Missing | Event version column exists; version migration tests absent. |
| 18 | Partial | Snapshot-backed rebuild endpoint exists; no live deletion/rebuild test. |

This is an incomplete implementation of the assessment and must not be presented as a finished submission. Unit tests currently cover allocation determinism, capacity, cancellation retention, dropped questions, multiple answers, and normalisation. The pure allocation benchmark used 900,000 synthetic candidates, 450 centres, three shifts, and 1,000 seats per centre/shift; it took 3.24 seconds and used about 405 MB of heap on the local Windows host. Live system tests could not run because Docker registry DNS access failed.

## AI use

AI generated the implementation and this document. Its output was checked with TypeScript, unit tests, and Compose syntax validation. No production load or failure claim is made without a measured run.
