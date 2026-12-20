# Events and queues

Events are rows in `outbox` with `id`, `type`, `version` (currently 1), `aggregate_id`, JSON `payload`, `correlation_id`, and timestamps. A domain transaction writes its own state and event atomically. The worker polls undispatched rows and enqueues jobs; it marks an event delivered only after enqueue succeeds. Replay is safe because queue job IDs and database uniqueness keys are stable.

| Event | Producer | Consumer / job | Payload |
| --- | --- | --- | --- |
| ApplicantCreated | API | Audit only | Application input |
| PaymentConfirmed | API callback | Audit only | Applicant ID, purpose |
| CentreCreated | API | Audit only | Centre data |
| CentreCancelled | API | Audit only | Centre ID |
| AllocationChanged | Allocation transaction | `card` | Centre, shift, card revision, reissue flag |
| PhotoChanged | API | Priority `card` | Revision |
| CardReady | Card worker | Audit only | Revision |
| AttendanceObserved | API | score | Presence and observed time |
| SheetUploaded | API | `score` | Shift and checksum |
| AnswerKeyPublished | API | `score` for matching sheets | Shift, key version, status |
| SheetScored | Score worker | Audit only | Sheet, key version, raw, wrong |
| ObjectionFiled | API | Audit only | Objection input |
| ObjectionDecided | API | Audit only | Upheld or rejected |
| ResultRevisionReady | Result preparation | publish | Revision and release time |
| NotificationDelivered | Notification worker | Audit only | Channel and topic |

The card worker records a centre-change notification in the same transaction that makes a replacement card ready. The allocation revision identifies the move even when a photo update supersedes a queued card. PhotoChanged events are dispatched first. The dispatcher routes NotificationRequested to notify by notification ID. ResultRevisionReady waits for the release clock, then goes to publish with revision, releaseAt and reason. Separate BullMQ queues card, score, notify and publish use stable IDs and exponential retry starting at one second. Publication gets 19 attempts, other work gets eight. Photo changes and replacement cards have priority 1; bulk cards and scoring use priority 10. Failed jobs remain queryable in BullMQ but there is no separate dead-letter queue or recovery UI yet. Unknown event versions are not currently handled; a production consumer must route them to quarantine rather than silently acknowledge them.

The publication worker sends POST /revisions to the internal department simulator. Verify x-signature by computing HMAC-SHA256 over the exact request body with DEPARTMENT_KEY, decoding the hexadecimal signature and comparing equal-length buffers with timingSafeEqual. Duplicate revisions keep the first receipt. The default demo key is public and unsuitable for deployment.
