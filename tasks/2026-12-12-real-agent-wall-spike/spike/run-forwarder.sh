#!/bin/sh
# Can a process behind the product's wall (no network, no key) still reach the
# model service, through a forwarder outside the wall that adds the key?
# The key here is a made-up one and the process inside sends none. A request
# with no key at all gets one answer from the model service (asked first, from
# outside, as the comparison); a request with a wrong key gets another,
# "invalid x-api-key". The second answer, from inside, shows the request
# arrived carrying the key the forwarder added. No model is called and nothing
# is billed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT="${SPIKE_ROOT:-/var/tmp/vgv-agent-spike}"
mkdir -p "$ROOT" && ROOT=$(cd "$ROOT" && pwd -P)
BASE="$ROOT/forwarder"
rm -rf "$BASE"; mkdir -p "$BASE/gate" "$BASE/project"
BODY='{"model":"claude-haiku-5-5","max_tokens":8,"messages":[{"role":"user","content":"ok"}]}'
echo "for comparison, asked from outside with no key: $(curl -s --max-time 25 https://api.anthropic.com/v1/messages -H 'content-type: application/json' -H 'anthropic-version: 2023-06-01' -d "$BODY" | head -c 220)"
FORWARD_KEY="not-a-real-key" bun "$HERE/forwarder.ts" "$BASE/gate/model.sock" > "$BASE/forwarder.log" 2>&1 &
forwarder=$!
tries=0
until [ -S "$BASE/gate/model.sock" ] || [ $tries -ge 50 ]; do tries=$((tries + 1)); sleep 0.1; done
[ -S "$BASE/gate/model.sock" ] || { echo "the forwarder did not start: $(cat "$BASE/forwarder.log")"; kill $forwarder 2>/dev/null; exit 1; }

cat > "$BASE/project/inside.sh" <<INNER
echo "key-like variables inside: \$(env | cut -d= -f1 | grep -c -i -E 'KEY|TOKEN')"
echo "another site, directly: \$(curl -s -o /dev/null --max-time 6 https://example.com/ && echo reached || echo 'not reached')"
echo "model service, directly: \$(curl -s -o /dev/null --max-time 6 https://api.anthropic.com/ && echo reached || echo 'not reached')"
echo "model service, through the forwarder: \$(curl -s --max-time 25 --unix-socket $BASE/gate/model.sock http://model/v1/messages -H 'content-type: application/json' -H 'anthropic-version: 2023-06-01' -d '$BODY' | head -c 220)"
echo "another path, through the forwarder: \$(curl -s --max-time 10 --unix-socket $BASE/gate/model.sock http://model/other)"
INNER

# The wall as src/engine/wall.ts builds it (no network), plus the folder that holds the socket, read-only.
set -- --unshare-user --unshare-pid --unshare-ipc --unshare-uts --unshare-cgroup-try --unshare-net --die-with-parent
for dir in /usr /bin /sbin /lib /lib32 /lib64 /libx32 /etc; do
  if [ -L "$dir" ]; then set -- "$@" --symlink "$(readlink "$dir")" "$dir"; elif [ -d "$dir" ]; then set -- "$@" --ro-bind "$dir" "$dir"; fi
done
set -- "$@" --proc /proc --dev /dev --tmpfs /tmp --dir /run --dir "$HOME" --bind "$BASE/project" "$BASE/project" --ro-bind "$BASE/gate" "$BASE/gate"
env -i PATH=/usr/bin:/bin HOME="$HOME" TMPDIR=/tmp bwrap "$@" --chdir "$BASE/project" -- sh inside.sh
kill $forwarder 2>/dev/null
wait $forwarder 2>/dev/null
tries=0
while kill -0 $forwarder 2>/dev/null && [ $tries -lt 50 ]; do tries=$((tries + 1)); sleep 0.1; done
echo "forwarder stopped: $(kill -0 $forwarder 2>/dev/null && echo no || echo yes)"
