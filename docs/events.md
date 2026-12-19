# Events and queues

Events are rows in `outbox` with `id`, `type`, `version` (currently 1), `aggregate_id`, JSON `payload`, `correlation_id`, and timestamps. A domain transaction writes its own state and event atomically. The worker polls undispatched rows and enqueues jobs; it marks an event delivered only after enqueue succeeds. Replay is safe because queue job IDs and database uniqueness keys are stable.

| Event | Producer | Consumer / job | Payload |
| --- | --- | --- | --- |
| ApplicantCreated | API | Audit only | Application input |
| PaymentConfirmed | API callback | Audit only | Applicant ID, purpose |
| CentreCreated | API | Audit only | Centre data |
| CentreCancelled | API | Audit only | Centre ID |
| AllocationChanged | Allocation transaction | `card` | Centre, shift, revision |
| PhotoChanged | API | Priority `card` | Revision |
| CardReady | Card worker | Audit only | Revision |
| AttendanceObserved | API | Audit only | Presence and observed time |
| SheetUploaded | API | `score` | Shift and checksum |
| AnswerKeyPublished | API | `score` for matching sheets | Shift, key version, status |
| SheetScored | Score worker | Audit only | Sheet, key version, raw, wrong |
| ObjectionFiled | API | Audit only | Objection input |
| ObjectionDecided | API | Audit only | Upheld or rejected |
| ResultRevisionReady | Result preparation | Audit only | Revision and release time |
| NotificationDelivered | Notification worker | Audit only | Channel and topic |

The BullMQ `pariksha` queue contains `card`, `score`, and `notify` jobs. All use exponential backoff starting at one second, eight attempts, and stable job IDs. Card photo changes have priority 1; bulk cards and scoring use priority 10. Failed jobs remain queryable in BullMQ but there is no separate dead-letter queue or recovery UI yet. Unknown event versions are not currently handled; a production consumer must route them to quarantine rather than silently acknowledge them.

Department-signed notifications and verification are not implemented. No cryptographic claim should be inferred from the demo notification endpoint.
