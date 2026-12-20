# ParikshaHub solution and status

## Derived requirements and conflicts

The board needs an auditable path from application to selection, with retry-safe payments, accessible capacity-constrained allocations, versioned admit cards, durable sheet ingestion, answer-key revision, traceable scores, scheduled publication, and revision history. Candidates must see only their own private data. Operational work must continue across worker restarts.

Several statements need interpretation. A candidate has one seat **after successful allocation**, since they have none before that stage. An impossible capacity plan must fail without changing any allocation. Exact external message delivery cannot be proved when a vendor silently drops messages without receipts or idempotency support; the simulator reports loss explicitly so the worker can try WhatsApp. Real silent loss detection remains unimplemented. The result gate requires allocation and attendance for every eligible candidate, a sheet for every candidate marked present, and final-key scoring. It does not reconcile physical hub manifests, so the board must still verify those before a production release.

## Architecture

```mermaid
flowchart LR
  UI[React/Vite candidate UI] --> API[Express API]
  API --> PG[(PostgreSQL)]
  API --> RD[(Redis / BullMQ)]
  API --> S3[(LocalStack S3)]
  PG --> OB[Transactional outbox]
  OB --> D[Dispatcher]
  D --> RD
  RD --> WK[Card, score, notify and publish workers]
  WK --> V[Vendor simulator]
  WK --> DE[Department simulator]
  GW[Gateway simulator] --> API
  WK --> PG
  WK --> S3
```

The exam API and its dispatcher share one PostgreSQL store with independently scalable card, scoring, delivery and publication workers. A gateway simulator owns its payment ledger, a vendor simulator owns SMS and WhatsApp receipts and a department simulator stores signed revision messages. These simulators use separate logical Redis databases. They are external test doubles. The core still lacks three independent domain services with private databases. The schema uses pg directly, without Prisma or Drizzle.

## Decisions

1. PostgreSQL holds authoritative payments, allocations, key versions, scores, and result revisions. Unique constraints prevent duplicate payment records, seats per candidate, scores per key, and notification records. The current allocation run serializes with an advisory lock, then checks capacity in a deterministic pure function before writing.
2. Redis and BullMQ provide priority, retries, and worker concurrency. PostgreSQL outbox events survive a crash between a state change and job enqueue. Dead-letter inspection and recovery are still needed.
3. LocalStack S3 stores card PDFs, uploaded photos, and sheet payloads. Uploaded PNG/JPEG photos are embedded in cards. The demonstration sheet upload accepts one JSON sheet per request; resumable multipart upload and image OCR are not implemented.
4. Result revisions are immutable snapshots in PostgreSQL and S3; a release timestamp gates lookups. A missing result projection can be restored from a hash-checked S3 snapshot. Ranking uses normalised marks, fewer wrong answers, earlier birth date, then candidate ID for stable ordering. Zero variance within a shift maps to overall mean; this is an explicit fallback because the formula otherwise divides by zero.
5. Demo access uses `x-demo-user` only. It is not authentication and must be replaced before public deployment.

## Performance decisions

Allocation indexes retained seats by centre and shift, parses timestamps once and sorts candidate indices. The board lock serializes cancellation and allocation. Photo changes take a shared lock so they cannot race a centre move. A cancellation revokes current cards immediately. The board then calls `POST /allocation/run` to move affected candidates. If capacity is insufficient, the run rolls back and the cancelled cards remain invalid.

Allocation writes and result projection writes use batches of 5,000 rows within one transaction. The algorithm benchmark excludes database, broker and PDF work. Both allocation and ranking still require the full cohort in memory. The API currently runs these operations synchronously.

## Scenario status

| # | Status | Evidence / gap |
| --- | --- | --- |
| 1 | Tested locally | Gateway timeout after ledger write, idempotent retry and callbacks an hour apart on the demo clock. |
| 2 | Partial | Two 900,000-person in-memory passes in 10.54 s on the Windows host, 419 MB heap sampled afterward. Live database test uses 20. |
| 3 | Partial | 20 candidates moved. Old QR codes failed immediately and each replacement generated one delivered notice. Seeded tests also check retained seats. |
| 4 | Partial | SIGKILL during 20-card run. Recovery verified by PDF signatures and event count. No full-scale run. |
| 5 | Partial | Fixture checks one replacement and QR revocation. Queue priority under backlog remains unmeasured. |
| 6 | Partial | Status endpoint returns queue state; no concurrent load test. |
| 7 | Partial | Hub fixture resumes at a sheet boundary and replays twice. No interrupted byte transfer or OCR. |
| 8 | Missing | OCR and human review queue absent. |
| 9 | Partial | Objection/payment/refund idempotency exists; 12,000-case test absent. |
| 10 | Partial | Two final keys with three changes and a drop. Checked all 20 raw and normalised marks on one shift. Revision reason supplied manually. |
| 11 | Partial | Fixture kills the worker during version 2 and checks 40 score events across two versions. Full scale remains untested. |
| 12 | Partial | Release gate and result load tested with scoring stopped. Single hot candidate only. |
| 13 | Partial | Rate limit and forced SMS loss with WhatsApp fallback. No delayed receipt reconciliation or full-scale run. |
| 14 | Partial | Immutable snapshots and a signed department simulator. No correction workflow for individual shifts or day-long outage test. |
| 15 | Partial | Fixture verifies a stale presence cannot override absence. A newer presence allows scoring. Late corrections after publication need a new revision. |
| 16 | Missing | Corrupt image handling and alert absent. |
| 17 | Missing | Event version column exists; version migration tests absent. |
| 18 | Partial | Rebuilt the second revision from its S3 snapshot after deleting projection rows. No full event replay. |

Priority went to repeatable payment, card and scoring failure checks because the assessment places correctness under failure first. The isolated runner uses fixed data and tests selected invariants. It does not exercise every scenario.

## AI use

AI generated the implementation and this document. Its output was checked with TypeScript, unit tests, Compose startup, API assertions, a card worker crash and scaled-down load tests. No production load or failure claim is made without a measured run.
