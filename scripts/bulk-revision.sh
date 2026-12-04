#!/usr/bin/env bash
#
# Drives bulk generation of OKNotes revision sheets against production.
#
#   ./scripts/bulk-revision.sh <cookie-jar> [limit]
#
# The generation endpoint is intentionally bounded (a few sheets per request),
# so this script repeats until the endpoint reports nothing left. It stops on
# N consecutive fully-failed batches so a provider outage does not spin forever.
set -u

JAR="${1:?cookie jar required}"
LIMIT="${2:-2}"
LOG="${3:-.bulk-revision.log}"
: > "$LOG"

fails=0
for i in $(seq 1 200); do
  out=$(curl -s -m 150 -b "$JAR" -X POST https://oknotes.in/api/admin/revision/generate \
    -H "Content-Type: application/json" -H "Origin: https://oknotes.in" \
    -d "{\"limit\":$LIMIT}")

  rem=$(printf '%s' "$out" | sed -n 's/.*"remaining":\([0-9]*\).*/\1/p')
  gen=$(printf '%s' "$out" | sed -n 's/.*"generated":\[//p' | grep -o '"ok":true' | wc -l | tr -d ' ')
  printf '%s batch=%s remaining=%s generated=%s\n' "$(date -u +%H:%M:%S)" "$i" "${rem:-?}" "$gen" >> "$LOG"

  if [ "${rem:-x}" = "0" ]; then
    echo "DONE remaining=0" >> "$LOG"
    exit 0
  fi

  if [ "$gen" = "0" ]; then
    fails=$((fails + 1))
  else
    fails=0
  fi
  if [ "$fails" -ge 5 ]; then
    echo "ABORT 5 consecutive batches generated nothing" >> "$LOG"
    exit 2
  fi
done

echo "ABORT iteration cap reached" >> "$LOG"
exit 3
