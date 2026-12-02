# ISFY sandbox — captured response formats

Live snapshots of every ISFY sandbox endpoint we build against, captured **2026-12-02**.
Purpose: a **safety reference** — if the sandbox is ever down or changed, these show the exact
shape each endpoint returns, so we can keep building and testing offline.

> All data here is **fake/test** data. No keys are required for any of these endpoints.

## Base URLs
- Leads:   `https://app.isellforyou.com/api/public/sandbox/leads`
- Aircall: `https://app.isellforyou.com/api/public/sandbox/aircall/v1`

The Aircall base mirrors the **real Aircall API** (`https://api.aircall.io/v1`) field-for-field,
so code built against it works unchanged once a real key + base URL are provided.

---

## The files

| # | File | Endpoint | What it is |
|---|------|----------|------------|
| 01 | `01_leads_list.json` | `GET /leads?limit=50` | The lead queue (store events to call) |
| 02 | `02_lead_one.json` | `GET /leads/lead_test_001` | A single lead (wrapped in `data`) |
| 03 | `03_aircall_calls_list.json` | `GET /aircall/v1/calls` | All calls, Aircall format |
| 04 | `04_aircall_call_one.json` | `GET /aircall/v1/calls/900000001` | One **outbound, answered** call |
| 05 | `05_aircall_transcription.json` | `GET /aircall/v1/calls/900000001/transcription` | The call's transcript |
| 06 | `06_aircall_call_ended_event.json` | `GET /aircall/v1/calls/900000001/event` | Sample `call.ended` webhook payload |
| 07 | `07_aircall_call_missed.json` | `GET /aircall/v1/calls/900000007` | An **inbound, missed** call (no transcript) |

---

## Format notes (what we build against)

### Leads (01, 02)
- List: `{ total, limit, offset, is_test, data: [lead] }`. Single: `{ is_test, data: lead }`.
- Lead: `{ id, event_id, event_type, created_at, store, customer{...}, order{...} }`.
- `event_type`: `abandoned_cart | payment_failed | order_completed`.
- `customer`: `first_name, last_name, email, phone, city, state, zip, country, timezone, past_orders, past_spend_cents`.
- `order`: `id, status, currency, total_cents, items[{name, quantity, unit_price_cents}], decline_reason, checkout_url`.
- **Amounts are in explicit `*_cents` integers — trust them, don't guess dollars.**

### Aircall call (03, 04, 07)
- List: `{ meta, calls: [call] }`. Single: the call object (same shape as a list row).
- Key fields: `id`, `sid`, `direction` (`inbound|outbound`), `status` (`done`…),
  `missed_call_reason`, `started_at`/`ended_at` (**unix seconds**), `duration`, `recording`
  (null in sandbox — no audio), `raw_digits`, `contact{...}`, `number{...}` (embedded), `user{...}` (embedded).
- **`number` and `user` are embedded inline** — there is no standalone `/numbers/:id` or `/users/:id` (they 404).
- **Correlate a call → a lead by `contact.phone_numbers[].value` / `contact.emails[].value`** (match the lead's customer). Digits only, since formats differ (`+12125550100` vs `+1 212-555-0100`).
- **Missed call:** `missed_call_reason` is set (e.g. `agents_did_not_answer`) and there's no transcript → log + flag for callback, never fabricate a review.

### Transcription (05)
- Shape: `{ transcription: { id, call_id, call_created_at, type, content: { language, utterances: [...] } } }`.
- Utterance: `{ start_time, end_time, text, participant_type, user_id? , phone_number? }`.
- **`participant_type`: `internal` → the closer, `external` → the customer.** (Maps to our `{role, text, ts}`.)
- A call with no transcription returns an error/empty — treat as "no transcript".

### call.ended event (06)
- Shape: `{ resource: "call", event: "call.ended", timestamp, token, data: { ...the full call... } }`.
- **We only rely on `data.id`**, then re-fetch the authoritative call + transcription from the API.
  Tano warned the sample "may differ a little from Aircall's real one" — reading only the id makes us
  immune to that.

---

## Re-capture command
```bash
# from repo root — refreshes every file above
tools/capture-sandbox-formats.sh    # (or re-run the curl+save loop)
```
