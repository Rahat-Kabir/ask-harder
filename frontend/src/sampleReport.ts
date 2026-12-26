import type { Report } from './api'

// A fictional finished interview for the public /sample page. It follows the
// same rules as a real report: evidence quotes are verbatim from the candidate
// turns, missing_points are exact answer-key strings, and the verdict and
// practice priorities are what backend/src/app/interviews/verdict.py returns
// for these scores. Change a score and those numbers must change with it.
export const SAMPLE_REPORT: Report = {
  id: 'sample',
  status: 'complete',
  profile: {
    role: 'Backend Engineer',
    seniority: 'senior',
    stack: ['Python', 'FastAPI', 'PostgreSQL', 'Redis', 'AWS'],
    competencies: [
      'API design',
      'query performance',
      'distributed systems',
      'operational ownership',
    ],
    resume_claims: [],
  },
  practice_tag: null,
  session_type: 'screen',
  finished_at: '2026-07-20T14:19:10Z',
  verdict: {
    decision: 'no',
    headline: 'You would not pass a senior Backend Engineer round.',
    rationale:
      'You scored 48/100 against a 75 bar for senior level. Your caching answer (31/100) is what sinks it, and depth was your weakest dimension across the interview.',
    bar: 75,
    overall: 47.9,
  },
  practice_priorities: [
    {
      tag: 'system_design/caching',
      score: 31.2,
      reason:
        'Selected because answers in this area averaged 31.2/100. Correctness was the weakest dimension, and 4 required points were missed.',
    },
    {
      tag: 'databases/query-optimization',
      score: 43.8,
      reason:
        'Selected because answers in this area averaged 43.8/100. Depth was the weakest dimension, and 3 required points were missed.',
    },
  ],
  questions: [
    {
      position: 0,
      qtype: 'warmup',
      text: 'Tell me about a backend service you owned in production. What was your role, and what changed because of your work?',
      tags: ['behavioral/ownership'],
      answer_key: {
        required_points: [
          'Names a specific service and what it did for the business',
          'Separates their own contribution from the team’s',
          'Gives a measurable outcome with a before and after',
          'Describes something that went wrong and what they changed',
        ],
        strong_signals: [
          'Explains why this work was prioritized over alternatives',
        ],
        red_flags: ['Says "we" throughout and never claims a decision'],
      },
      turns: [
        {
          id: 'sample-q1-question',
          role: 'interviewer',
          content:
            'Tell me about a backend service you owned in production. What was your role, and what changed because of your work?',
          is_probe: false,
          is_skip: false,
          question_position: 0,
          created_at: '2026-07-20T14:02:00Z',
        },
        {
          id: 'sample-q1-answer',
          role: 'candidate',
          content:
            'I owned the notifications service at a logistics company. It sent delivery updates by email and SMS, about two million messages a day. I was the main engineer on it. I moved sending out of the request path and into a queue with workers, and p95 on the order API dropped from around 900 ms to 180 ms because it stopped waiting on the SMS provider.',
          is_probe: false,
          is_skip: false,
          question_position: 0,
          created_at: '2026-07-20T14:04:05Z',
        },
        {
          id: 'sample-q1-probe',
          role: 'interviewer',
          content:
            'What broke after you moved to the queue, and what did you change because of it?',
          is_probe: true,
          is_skip: false,
          question_position: 0,
          created_at: '2026-07-20T14:04:12Z',
        },
        {
          id: 'sample-q1-follow-up',
          role: 'candidate',
          content:
            'Nothing major really. We had some duplicate messages at the start but the team sorted it out pretty quickly and it has been stable since.',
          is_probe: false,
          is_skip: false,
          question_position: 0,
          created_at: '2026-07-20T14:05:10Z',
        },
      ],
      evaluation: {
        scores: { correctness: 4, depth: 3, structure: 4, communication: 4 },
        evidence: [
          {
            claim: 'Quantified the outcome with a clear before and after',
            quote:
              'p95 on the order API dropped from around 900 ms to 180 ms because it stopped waiting on the SMS provider',
            supports: true,
          },
          {
            claim: 'Named a specific decision as their own',
            quote:
              'I moved sending out of the request path and into a queue with workers',
            supports: true,
          },
          {
            claim:
              'Waved away the incident and credited the fix to someone else',
            quote:
              'We had some duplicate messages at the start but the team sorted it out pretty quickly',
            supports: false,
          },
        ],
        missing_points: [
          'Describes something that went wrong and what they changed',
        ],
        model_answer:
          'I owned the notifications service, which sent about two million delivery updates a day. Order requests were blocking on our SMS provider, so I moved sending into a queue with workers, and p95 on the order API fell from 900 ms to 180 ms. That introduced a bug: workers that timed out after sending would retry, so some customers got the same text twice. I added an idempotency key per order event, checked it before each send, and put an alert on the duplicate rate. If I did it again, I would design for at-least-once delivery from the first day.',
        judge_model: 'sample',
      },
    },
    {
      position: 1,
      qtype: 'technical',
      text: 'An endpoint lists a customer’s open orders, newest first. As the orders table grew to 80 million rows, it went from 40 ms to 4 seconds. Walk me through how you diagnose it and what you change.',
      tags: ['databases/query-optimization'],
      answer_key: {
        required_points: [
          'Runs EXPLAIN (ANALYZE, BUFFERS) on the real query before changing anything',
          'Proposes a composite index on customer_id, status and created_at',
          'Explains why column order in the index matters for the filter and the sort',
          'Names the write and storage cost of adding an index',
          'Builds the index without blocking writes, using CREATE INDEX CONCURRENTLY',
        ],
        strong_signals: [
          'Suggests a partial index covering only open orders',
          'Checks for stale statistics or a bad row estimate',
        ],
        red_flags: [
          'Adds an index to every column without looking at a plan',
          'Reaches for sharding or a bigger instance first',
        ],
      },
      turns: [
        {
          id: 'sample-q2-question',
          role: 'interviewer',
          content:
            'An endpoint lists a customer’s open orders, newest first. As the orders table grew to 80 million rows, it went from 40 ms to 4 seconds. Walk me through how you diagnose it and what you change.',
          is_probe: false,
          is_skip: false,
          question_position: 1,
          created_at: '2026-07-20T14:05:20Z',
        },
        {
          id: 'sample-q2-answer',
          role: 'candidate',
          content:
            'First I would run EXPLAIN ANALYZE with buffers on the slow query to see if it is doing a sequential scan. Most likely it is missing an index. I would add indexes on customer_id, status and created_at, one on each, so Postgres can pick whichever is best. That should bring it back down to milliseconds.',
          is_probe: false,
          is_skip: false,
          question_position: 1,
          created_at: '2026-07-20T14:07:45Z',
        },
        {
          id: 'sample-q2-probe',
          role: 'interviewer',
          content:
            'You have three separate indexes. How does Postgres return the newest open orders for one customer, and what do those indexes cost you?',
          is_probe: true,
          is_skip: false,
          question_position: 1,
          created_at: '2026-07-20T14:07:53Z',
        },
        {
          id: 'sample-q2-follow-up',
          role: 'candidate',
          content:
            'It can combine them, I think it does a bitmap scan. Then it sorts. Actually one composite index on customer_id, status, created_at would probably be better. I am not sure the order matters that much as long as all three are in there. Indexes are cheap, so I would not worry about the cost on reads this slow.',
          is_probe: false,
          is_skip: false,
          question_position: 1,
          created_at: '2026-07-20T14:09:30Z',
        },
      ],
      evaluation: {
        scores: { correctness: 3, depth: 2, structure: 3, communication: 3 },
        evidence: [
          {
            claim: 'Looked at the query plan before proposing a fix',
            quote:
              'First I would run EXPLAIN ANALYZE with buffers on the slow query',
            supports: true,
          },
          {
            claim: 'Reached the right composite index, but only after a probe',
            quote:
              'Actually one composite index on customer_id, status, created_at would probably be better',
            supports: true,
          },
          {
            claim:
              'Dismissed column order, which decides whether the index can serve the sort',
            quote:
              'I am not sure the order matters that much as long as all three are in there',
            supports: false,
          },
          {
            claim: 'Ignored write overhead on an 80-million-row table',
            quote: 'Indexes are cheap, so I would not worry about the cost',
            supports: false,
          },
        ],
        missing_points: [
          'Explains why column order in the index matters for the filter and the sort',
          'Names the write and storage cost of adding an index',
          'Builds the index without blocking writes, using CREATE INDEX CONCURRENTLY',
        ],
        model_answer:
          'I would run EXPLAIN (ANALYZE, BUFFERS) with a real slow customer_id and compare estimated rows with actual rows. I expect Postgres is reading far more rows than it returns, then sorting them. The fix is one composite index on (customer_id, status, created_at DESC). The two equality columns come first so matching rows sit together, and created_at comes last so they are already in order and a LIMIT can stop early. If most orders are closed, a partial index on open orders is smaller still. Every index adds work to each insert and takes disk, so I would drop any index this one replaces. On a live table I would build it with CREATE INDEX CONCURRENTLY, then rerun the plan to confirm the sort is gone.',
        judge_model: 'sample',
      },
    },
    {
      position: 2,
      qtype: 'system_design',
      text: 'Design the read path for product prices on a store that peaks at 50,000 reads per second. Prices change a few thousand times a day, and a customer must never be charged a stale price.',
      tags: ['system_design/caching'],
      answer_key: {
        required_points: [
          'Places a cache in front of the database for the read-heavy path',
          'States a staleness bound and how price updates invalidate the cache',
          'Re-reads the price from the source of truth at checkout',
          'Describes what happens when the cache is down or cold',
          'Prevents a stampede when a hot key expires',
        ],
        strong_signals: [
          'Estimates cache size and hit rate from the numbers given',
          'Separates the displayed price from the charged price early',
        ],
        red_flags: ['Treats the cache as the source of truth for checkout'],
      },
      turns: [
        {
          id: 'sample-q3-question',
          role: 'interviewer',
          content:
            'Design the read path for product prices on a store that peaks at 50,000 reads per second. Prices change a few thousand times a day, and a customer must never be charged a stale price.',
          is_probe: false,
          is_skip: false,
          question_position: 2,
          created_at: '2026-07-20T14:09:42Z',
        },
        {
          id: 'sample-q3-answer',
          role: 'candidate',
          content:
            'Postgres will not like 50k reads a second, so I\'d just throw a cache in front of it. Redis, keyed by product ID. The API checks Redis first, and on a miss it reads Postgres and writes the value back. Redis can easily handle that load. The services are stateless so we can autoscale them behind a load balancer.',
          is_probe: false,
          is_skip: false,
          question_position: 2,
          created_at: '2026-07-20T14:13:10Z',
        },
        {
          id: 'sample-q3-first-probe',
          role: 'interviewer',
          content:
            'A price changes while the old one is cached. What does the customer see, and what are they charged?',
          is_probe: true,
          is_skip: false,
          question_position: 2,
          created_at: '2026-07-20T14:13:18Z',
        },
        {
          id: 'sample-q3-first-follow-up',
          role: 'candidate',
          content:
            'I would put a TTL on it so it refreshes. Maybe five minutes, something like that. Checkout would use the same price from the cache so the customer is charged what they saw on the page.',
          is_probe: false,
          is_skip: false,
          question_position: 2,
          created_at: '2026-07-20T14:15:30Z',
        },
        {
          id: 'sample-q3-second-probe',
          role: 'interviewer',
          content: 'It is peak traffic and Redis goes down. What happens next?',
          is_probe: true,
          is_skip: false,
          question_position: 2,
          created_at: '2026-07-20T14:15:38Z',
        },
        {
          id: 'sample-q3-second-follow-up',
          role: 'candidate',
          content:
            'It would fall back to Postgres, so the site stays up. It would just be slower until Redis comes back. We would run Redis in a cluster anyway so that should not really happen.',
          is_probe: false,
          is_skip: false,
          question_position: 2,
          created_at: '2026-07-20T14:18:20Z',
        },
      ],
      evaluation: {
        scores: { correctness: 2, depth: 2, structure: 2, communication: 3 },
        evidence: [
          {
            claim: 'Described a working cache-aside read path',
            quote:
              'The API checks Redis first, and on a miss it reads Postgres and writes the value back',
            supports: true,
          },
          {
            claim:
              'Broke the one hard requirement by charging a price that can be stale',
            quote: 'Checkout would use the same price from the cache',
            supports: false,
          },
          {
            claim: 'Guessed a staleness bound and never mentioned invalidation',
            quote: 'Maybe five minutes, something like that',
            supports: false,
          },
          {
            claim:
              'Sent the full 50,000 reads per second to a database they had just said could not take it',
            quote: 'It would fall back to Postgres, so the site stays up',
            supports: false,
          },
        ],
        missing_points: [
          'States a staleness bound and how price updates invalidate the cache',
          'Re-reads the price from the source of truth at checkout',
          'Describes what happens when the cache is down or cold',
          'Prevents a stampede when a hot key expires',
        ],
        model_answer:
          'I would split this into two prices: the one we display and the one we charge. Display reads go through Redis, keyed by product ID. Each price update commits to Postgres and then deletes the cached key, with a 60-second TTL as a backstop if that delete is lost, so a displayed price is at most about a minute old. Checkout never uses the cache. It reads the current price from Postgres inside the order transaction, and if it differs from what the customer saw, we ask them to confirm. When a hot key expires, one request refills it while the others briefly serve the old value. If Redis goes down, Postgres cannot absorb 50,000 reads per second, so each API instance keeps a small in-process cache and we limit how many requests may reach the database. Some product pages degrade, but checkout keeps working.',
        judge_model: 'sample',
      },
    },
  ],
  previous_attempt: null,
  share_token: null,
}
