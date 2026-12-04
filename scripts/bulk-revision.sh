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

prev=-1
stalls=0
for i in $(seq 1 200); do
  out=$(curl -s -m 150 -b "$JAR" -X POST https://oknotes.in/api/admin/revision/generate \
    -H "Content-Type: application/json" -H "Origin: https://oknotes.in" \
    -d "{\"limit\":$LIMIT}")

  rem=$(printf '%s' "$out" | sed -n 's/.*"remaining":\([0-9]*\).*/\1/p')
  printf '%s batch=%s remaining=%s\n' "$(date -u +%H:%M:%S)" "$i" "${rem:-?}" >> "$LOG"

  if [ "${rem:-x}" = "0" ]; then
    echo "DONE remaining=0" >> "$LOG"
    exit 0
  fi

  # Progress is measured by how much work is left, not by counting successes in
  # the response body (a batch can legitimately return one success and one error).
  if [ "${rem:-x}" != "x" ] && [ "$rem" -lt "$prev" ] 2>/dev/null; then
    stalls=0
  else
    stalls=$((stalls + 1))
  fi
  prev="${rem:-$prev}"

  if [ "$stalls" -ge 8 ]; then
    echo "ABORT no progress in 8 batches (see endpoint response above)" >> "$LOG"
    exit 2
  fi
done

echo "ABORT iteration cap reached" >> "$LOG"
exit 3
