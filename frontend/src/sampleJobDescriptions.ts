// One-click job descriptions for visitors who want to try an interview without
// finding a real posting first. The companies are deliberately unnamed.
export const SAMPLE_JOB_DESCRIPTIONS: { label: string; jdText: string }[] = [
  {
    label: 'Senior Backend · Python/Postgres',
    jdText: `Senior Backend Engineer

We run a payments platform for small online stores. You will own the services that create, settle and refund orders.

What you will do
- Design and run Python (FastAPI) services backed by PostgreSQL
- Keep order and payment APIs fast and correct as traffic grows
- Build background jobs that survive retries and partial failures
- Lead design reviews and mentor two mid-level engineers
- Share an on-call rotation and write the follow-up after incidents

What we look for
- 5+ years building backend systems in production
- Strong SQL: indexing, query plans, transactions, isolation levels
- Experience with caching (Redis), message queues and idempotent APIs
- Comfort with Docker, AWS and production monitoring
- Clear explanations of trade-offs, in writing and in person`,
  },
  {
    label: 'Frontend · React/TypeScript',
    jdText: `Frontend Engineer (mid-level)

We build scheduling software used all day by clinic staff. You will work on the calendar and booking screens, where speed and accuracy matter.

What you will do
- Build features in React and TypeScript, from design review to release
- Keep a calendar with thousands of entries quick to scroll and edit
- Handle loading, error and conflict states for data shared between users
- Make every screen work with a keyboard and a screen reader
- Write component and end-to-end tests for critical flows

What we look for
- 3+ years of professional frontend work
- Solid React: state design, effects, rendering performance
- Strong TypeScript, HTML, CSS and browser fundamentals
- Experience consuming REST APIs and managing server state
- Practical knowledge of accessibility and Core Web Vitals`,
  },
  {
    label: 'Staff System Design',
    jdText: `Staff Software Engineer, Platform

We operate a real-time messaging platform that delivers billions of events a day across several regions. You will set technical direction for the systems every product team depends on.

What you will do
- Lead the architecture of event ingestion, storage and delivery
- Define consistency, ordering and delivery guarantees, and defend them
- Plan capacity and multi-region failover, then test that failover works
- Move critical systems to new designs without downtime
- Align several teams on shared interfaces and service level objectives

What we look for
- 8+ years in software engineering, including large distributed systems
- Deep knowledge of partitioning, replication, queues and caching
- A record of leading multi-team technical projects
- Experience with incident response, capacity planning and cost control
- The judgment to choose a simpler design and explain why`,
  },
]
