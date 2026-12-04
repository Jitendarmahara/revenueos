# RevenueOS — AI Closer Copilot & Call Review

Makes a human phone-sales team (like iSellForYou's closers) close more per hour. Two halves:

1. **Pre-call + live copilot** — ingest store events → score & rank leads → AI call prep → live
   in-call nudges → one-click payment link.
2. **Call review** — pull calls from **Aircall**, fetch the diarized transcript, and run an
   **evidence-backed AI QA rubric** that scores the call, attributes it to the closer, and produces a
   coaching plan. Live browser calls and Aircall calls run through the *same* review.

> Demo concept, not an iSellForYou product. Built to show how I'd approach their backend.

## Stack
- **Backend:** Node + Express + `ws` + Prisma + **Postgres**
- **Pipeline:** Kafka + a **transactional outbox** (at-least-once lead processing) + Redis + S3-mock —
  all via `docker-compose`
- **Frontend:** React + Vite + Tailwind
- **LLM:** DeepSeek behind a provider-agnostic adapter (`deepseek-chat` for live nudges/prep,
  `deepseek-reasoner` for the review rubric)
- **Telephony / transcripts:** Aircall API (calls + diarized transcription), swappable sandbox↔real via
  one env var. Live browser demo uses the Web Speech API; recordings are transcribed with Deepgram.
- **In-dashboard calling:** the Aircall **Everywhere** widget (embedded Workspace) carries the call
  audio inside the app, and the backend starts the call on that connected phone via the Aircall API —
  so a call is one click from the leads queue, with no typing and no Aircall website.
- **Realtime:** WebSocket (live call) + SSE (dashboard)

## Data sources — zero pre-seed
`LEADS_SOURCE=isfy` (sandbox) is **fully live**: leads come from the sandbox endpoint, calls/transcripts
from the Aircall sandbox, closers are upserted from `call.user`, and all stats are computed on read.
Nothing is seeded, and the dev-only tools that could inject non-sandbox data (Fire store event, Analyze
recording) are refused server-side and hidden in the UI. `LEADS_SOURCE=mock` uses generated demo data.

## Run (dev)

**Fastest — one command** (Docker required; add a DeepSeek key to `server/.env` for the AI features):
```bash
./start.sh        # infra + backend + frontend, then open http://localhost:5173
```

**Or step by step** (two terminals):
```bash
docker compose up -d            # Postgres, Redis, Kafka, s3-mock

# backend
cd server
npm install
cp .env.example .env            # set DEEPSEEK_API_KEY; sandbox URLs are pre-filled
npm run db:push                 # sync schema to Postgres
npm run dev                     # http://localhost:4000   (no seed in sandbox mode)

# frontend (new terminal)
cd client && npm install && npm run dev   # http://localhost:5173
```
Then click **Import from Aircall** → open the **Call reviews** and **Team** tabs.

## Make & review a real call (in-dashboard, end to end)

The call happens **inside the dashboard** — not on the Aircall website. Audio is carried by the
embedded Aircall **Everywhere** widget; the backend starts the call on that connected phone via the
Aircall API, so it's one click from the queue.

**One-time Aircall setup (what you need):**
1. An Aircall **user/agent** on the account, **assigned to an Aircall number**.
2. **Call Recording enabled** on that number — no recording → no transcript → no AI review.
3. In `server/.env`: `AIRCALL_API_ID`, `AIRCALL_API_TOKEN`, `AIRCALL_USER_ID`, `AIRCALL_NUMBER_ID`.
4. You, signed in to the **Aircall phone in the dashboard** and set **Available**.

**Each step:**
1. Open the dashboard → **Call queue**. The phone panel sits at the top — sign in once (green dot =
   *"Aircall phone connected"*). It stays connected as you switch tabs; a refresh reconnects silently.
2. Click **Call** on a lead — one click, no typing. The call rings your phone and connects in-app.
3. Talk, then hang up. Mute / hold / hang up are the widget's own in-call controls.
4. The call reviews itself: open **Call reviews** → it appears with a **QA score** (evidence-backed
   rubric) and an outcome read from the transcript.
5. Outcome meaning: **➲ Committed** = the customer agreed on the call (a verbal yes, *not* money) ·
   **Callback** = undecided / later · **Lost** = declined.
6. On a **Committed** call, click **Mark as paid** once the payment is confirmed → it flips to
   **✓ Won** and the revenue is booked. **Revenue moves only on this click** — a verbal yes never
   counts as money, and the committed state waits (even if the customer hangs up) until you confirm.

## Test
```bash
cd server && npm test           # unit tests: transcript classification, correlation, rubric roll-up
```

## Key env (`server/.env`)
| var | purpose |
|-----|---------|
| `LEADS_SOURCE` | `isfy` (live sandbox) or `mock` |
| `LEADS_ENDPOINT_URL` | sandbox leads endpoint |
| `AIRCALL_API_BASE` | sandbox now; `https://api.aircall.io/v1` for real Aircall |
| `AIRCALL_API_ID` / `AIRCALL_API_TOKEN` | Basic auth for real Aircall |
| `AIRCALL_USER_ID` | the agent who places calls (one-click dial from the queue) |
| `AIRCALL_NUMBER_ID` | the Aircall number the agent calls from |
| `AIRCALL_WEBHOOK_TOKEN` | optional shared token to verify inbound webhooks |
| `DEEPSEEK_API_KEY` | LLM key (gitignored) |

## Aircall review — how it works
A live in-dashboard call (via `/aircall/review-live/:id`, which polls until the transcript lands),
`call.ended` (webhook), **or** Import → fetch the call + transcript live → normalize utterances
(`internal`→closer, `external`→customer) → correlate to a lead by phone/email (matched/ambiguous/
unmatched) → classify (reviewable / voicemail / empty / one-sided) → for reviewable calls run the rubric
(5 fixed criteria, each with a transcript quote; overall is a deterministic weighted roll-up) → attribute
to the closer → persist. Idempotent on the Aircall call id. Transient fetch failures are retried
(per-request backoff, plus a retry pass over failed calls on each import); a call that still fails is
marked `failed` and retried on the next import.

## Build phases
1. ✅ Scaffold + schema + ranked queue
2. ✅ Lead ingestion (sandbox/live) + scoring (outbox → Kafka → worker)
3. ✅ AI call prep + pre-computed objection playbook
4. ✅ Live copilot (STT → instant playbook + streamed nudge)
5. ✅ Stripe close + post-call QA + revenue attribution
6. ✅ Live SSE dashboard + Team view
7. ✅ **Aircall review pipeline** (fetch → transcript → evidence rubric → closer attribution), unified
   across live / recording / Aircall sources
8. ✅ **In-dashboard calling** (Aircall Everywhere widget) — one-click dial from the queue, auto-review
   on hang-up, and a **Committed → Mark as paid** split so revenue is booked only on confirmed payment
9. ⏳ Deploy + Loom
