# Architecture

The diagram shows the infrastructure defined in this checkout. See [the test report](TEST_REPORT.md) for live verification status.

```mermaid
flowchart LR
    Person["Participant or organizer"] --> Hosting["Amplify Hosting<br/>React · TypeScript"]
    Hosting --> Auth["Amazon Cognito<br/>Managed sign-in · PKCE"]
    Hosting --> API["API Gateway HTTP API<br/>JWT authentication"]
    API --> App["Application Lambda<br/>Membership and role checks"]
    App --> State[("DynamoDB<br/>Exchange state · user inbox<br/>notification outbox · email jobs")]
    State -->|Outbox insert stream| Worker["Notification and lifecycle Lambda"]
    Scheduler["EventBridge Scheduler<br/>One-minute tick"] --> Worker
    Worker -->|Conditional projection and due jobs| State
    Worker -->|Resolve a verified account address| Auth
    Worker -->|Verified test inboxes| SES["Amazon SES<br/>Mumbai sandbox"]
    Worker -.->|Switch when configured| Resend["Resend"]
    SES -->|Delivery, delay, bounce, complaint| SNS["Amazon SNS"]
    SNS --> Worker
    App --> Logs["CloudWatch Logs"]
    Worker --> Logs
```

A draw, join, or withdrawal repair commits a versioned group item and any notification drafts in the same transaction. A worker writes a private inbox entry and eligible email job for each recipient using a deterministic key. The inbox can receive updates with email disabled. The worker checks current opt-in preferences and the verified Cognito email address before attempting delivery. Assignment messages link to an authenticated reveal route. The recipient’s name and wishlist are absent from notification payloads.

EventBridge Scheduler invokes a shared worker every minute. A sparse DynamoDB index tracks each group’s next deadline, each unpublished outbox event, and each due email job. Updating a deadline replaces the indexed due time. Draw, repair, and approval operations re-read authoritative state and use a revision check before writing. A stream invocation can project an outbox event immediately, and the scheduled worker recovers events still pending.

SES acceptance and a delivery receipt are separate states. The worker ties receipts to the provider’s message ID, including receipts that arrive before the API response is saved. A transient bounce ends tracking of that message. Permanent bounces and complaints also suppress future sends to the address fingerprint. Only the worker can access delivery and suppression records.
