#!/usr/bin/env bash
# Snapshot every ISFY sandbox response format into docs/sandbox-formats/.
# A safety reference: if the sandbox is down or changes, these show the exact shapes.
# Run from anywhere; writes relative to the repo root.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/docs/sandbox-formats"
LB="https://app.isellforyou.com/api/public/sandbox"
AB="$LB/aircall/v1"
mkdir -p "$OUT"

save() { # url outfile label
  local url="$1" out="$OUT/$2" label="$3" code
  code=$(curl -s -o "$out.raw" -w "%{http_code}" "$url")
  if python3 -I -c "import json;json.dump(json.load(open('$out.raw')),open('$out','w'),indent=2,ensure_ascii=False)" 2>/dev/null; then
    rm -f "$out.raw"; echo "  [$code] $label -> $2"
  else
    rm -f "$out.raw"; echo "  [$code] $label -> SKIPPED (non-JSON / error)"
  fi
}

echo "Capturing ISFY sandbox formats -> $OUT"
save "$LB/leads?limit=50"                "01_leads_list.json"               "leads (list)"
save "$LB/leads/lead_test_001"           "02_lead_one.json"                 "lead (single)"
save "$AB/calls"                         "03_aircall_calls_list.json"       "aircall calls (list)"
save "$AB/calls/900000001"               "04_aircall_call_one.json"         "aircall call (outbound/answered)"
save "$AB/calls/900000001/transcription" "05_aircall_transcription.json"    "aircall transcription"
save "$AB/calls/900000001/event"         "06_aircall_call_ended_event.json" "call.ended webhook event"
save "$AB/calls/900000007"               "07_aircall_call_missed.json"      "aircall call (inbound/missed)"
echo "Done."
