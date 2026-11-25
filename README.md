# RevenueOS — AI Revenue Recovery & Closer Copilot

A working demo of how to make a human phone-sales team (like iSellForYou's closers)
recover more revenue per hour: ingest store events → score & rank leads → AI call prep →
live in-call copilot → one-click payment link → revenue attribution on a live dashboard.

> Demo concept. Not an iSellForYou product. Built to show how I'd approach their backend.

## Stack
- **Backend:** Node + Express + `ws` + Prisma (SQLite locally → Postgres/Neon in prod)
- **Frontend:** React + Vite + Tailwind
- **LLM:** DeepSeek behind a provider-agnostic adapter (`deepseek-chat` live, `deepseek-reasoner` for prep/QA)
- **STT:** Web Speech API (free, in-browser) — swappable to Deepgram
- **Payments:** Stripe (test mode)
- **Realtime:** WebSocket (live call) + SSE (dashboard)

## Run (dev)
```bash
# backend
cd server
npm install
npm run db:push      # create the SQLite db from schema
npm run seed         # load demo customers / orders / ranked leads
npm run dev          # http://localhost:4000

# frontend (new terminal)
cd client
npm install
npm run dev          # http://localhost:5173
```

## Deploy (free: Render + Vercel)

The backend seeds demo data on boot, so it always comes up populated — no separate
database needed.

### 1. Backend → Render
1. Push this repo to GitHub (see below).
2. [render.com](https://render.com) → **New → Blueprint** → select this repo. It reads
   `render.yaml` and creates the `revenueos-api` web service (free plan, root `server/`).
3. In the service's **Environment** tab, add `DEEPSEEK_API_KEY` = your key.
   (`DATABASE_URL` and `DEEPSEEK_BASE_URL` come from the blueprint.)
4. Deploy. Note the URL, e.g. `https://revenueos-api.onrender.com`.
   - Free services sleep after ~15 min idle (~50s cold start) — open it once to wake it.

### 2. Frontend → Vercel
1. [vercel.com](https://vercel.com) → **Add New → Project** → import this repo.
2. Set **Root Directory** to `client`. Framework preset: Vite (build `npm run build`, output `dist`).
3. Add an Environment Variable: `VITE_API_BASE` = your Render URL (from step 1.4).
4. Deploy. The app talks to the backend over HTTPS; the WebSocket uses `wss://` automatically.

### Push to GitHub
```bash
cd revenueos
git init && git add . && git commit -m "RevenueOS demo"
gh repo create revenueos --private --source=. --push   # or --public
```
`.gitignore` keeps `server/.env` (your DeepSeek key) and the local SQLite db out of the repo.

## Build phases
1. ✅ Scaffold + schema + seed + ranked queue
2. ✅ Webhook ingestion + scoring + fire-event
3. ✅ AI call prep + pre-computed objection playbook
4. ✅ Live copilot (STT → instant playbook + streamed nudge)
5. ✅ Stripe close + post-call QA + revenue attribution
6. ✅ Live SSE dashboard
7. ⏳ Deploy + Loom
