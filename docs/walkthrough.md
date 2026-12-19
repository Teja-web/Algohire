# Recording plan

Prepare a local run of `.\scripts\verify.cmd` before recording. Use the project name beginning with phcheck printed by Compose. In a second terminal follow its card logs using `docker compose -p PROJECT logs -f card` with that project name. Start recording near the end of the unit tests. Keep the recording under three minutes.

## 0 to 35 seconds

Show the diagram in solution.md. Explain the shared exam database, transactional outbox, BullMQ queues, object store and simulator boundaries. Point out the remaining need for independent domain stores.

## 35 to 95 seconds

Show demo-0 in scripts/assessment.ts. Follow the timed-out payment and duplicate callback into one PaymentConfirmed event, then allocation and the card job. Show the SIGKILL in the card worker and the log showing restart. Explain that this fixture uses 20 candidates and that 900,000 is the separate in-memory benchmark.

## 95 to 155 seconds

Show the live assertions for card readiness, event count and PDF signatures. Trace demo-0 through attendance, sheet upload, duplicate replay, final-key scoring and publication. Explain the changed marks. Three answers move from correct to wrong at a cost of 1.25 each. The dropped question still earns one point.

## 155 to 175 seconds

Show the score assertions and the result snapshot rebuild. State the limits of the test. If timing slips, repeat the take with the stack warmed up. Keep the fault and its recovery visible.
