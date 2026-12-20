#!/usr/bin/env bash
# What Claude Code's print mode returns when a subscription's limit is reached (spec.md, section 6).
# Run it by hand while the limit is reached: the two requests are then refused. At any other time
# they are two very small requests on the subscription. Nothing is sent anywhere else, and no login
# is read here: the program signs in as it always does.
set -u
program="${CLAUDE_PROGRAM:-$(command -v claude)}"
out="${1:-$HOME/vigivela-limit-trial}/$(date +%Y%m%dT%H%M%S)"
[ -n "$program" ] || { echo "Claude Code was not found." >&2; exit 1; }
umask 077
mkdir -p "$out/empty" && cd "$out/empty" || exit 1
run() { # name, options...
  local name="$1" began ended code; shift
  began=$(date +%s)
  # A clean environment: a session's own retry settings would change what is seen.
  env -i HOME="$HOME" PATH="$PATH" TZ="${TZ:-}" timeout 180 "$program" -p --safe-mode --tools '' \
    --no-session-persistence "$@" 'Reply with the word OK.' > "$out/$name.out" 2> "$out/$name.err" < /dev/null
  code=$?; ended=$(date +%s)
  echo "$name: exit $code after $((ended - began)) s (124 means it was still waiting after 180 s)" | tee -a "$out/summary.txt"
}
date '+%F %T %Z' > "$out/summary.txt"
env -i HOME="$HOME" PATH="$PATH" "$program" --version >> "$out/summary.txt" 2>&1
run json --output-format json
run stream --output-format stream-json --verbose
echo "Kept in $out"
