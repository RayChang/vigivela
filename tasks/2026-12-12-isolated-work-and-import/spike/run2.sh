#!/bin/sh
# Spike only, second round (decision T1): the questions run.sh left open.
# Network measured against a real listener, the death of the wall's parent,
# what the environment carries in, what /proc shows, the compiled executable
# behind the wall against a real service outside it, and what a copy costs.
#
# It works in a fresh directory under /tmp, starts only processes of its own
# and stops them. Build first (bun run build).
# Usage: sh tasks/2026-12-12-isolated-work-and-import/spike/run2.sh
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
SPIKE_DIR=$(mktemp -d /tmp/vgv-wall-spike.XXXXXX) || exit 1
export SPIKE_DIR
P=$SPIKE_DIR
WALL="sh $HERE/wall.sh"
BUN_DIR=$(dirname "$(readlink -f "$(command -v bun)")")
cd "$P" || exit 1
mkdir -p proj/src work vstate vrun bin
echo hello > proj/src/a.txt
cp -a proj/. work/
echo "spike directory: $P"

echo "== 11 network, against a listener on the host's loopback"
/usr/bin/python3 - "$P/port" <<'EOF' &
import socket, sys
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(('127.0.0.1', 0)); s.listen(5); s.settimeout(6)
open(sys.argv[1], 'w').write(str(s.getsockname()[1]))
try:
    while True:
        c, _ = s.accept(); c.send(b'HOST-LOOPBACK'); c.close()
except Exception:
    pass
EOF
LISTENER=$!
while [ ! -s "$P/port" ]; do sleep 0.05; done
PORT=$(cat "$P/port")
PROBE="import socket,sys
try:
    s = socket.create_connection(('127.0.0.1', $PORT), 2); print('reached:', s.recv(20).decode())
except Exception as e:
    print('not reached:', type(e).__name__)"
echo "outside:    $(/usr/bin/python3 -c "$PROBE")"
echo "net none:   $($WALL none /usr/bin/python3 -c "$PROBE")"
echo "net host:   $($WALL host /usr/bin/python3 -c "$PROBE")"
kill $LISTENER 2>/dev/null; wait $LISTENER 2>/dev/null

echo "== 12 the wall's parent is killed: everything inside ends"
sh -c "$WALL none sh -c 'setsid sleep 304 & sleep 305' & wait" &
PARENT=$!
sleep 0.7
echo "before: $(pgrep -x sleep -a | grep -c 'sleep 30[45]') sleeping"
kill -KILL $PARENT
sleep 0.7
echo "after:  $(pgrep -x sleep -a | grep -c 'sleep 30[45]') sleeping"

echo "== 13 environment"
echo "as started:  $(SPIKE_MARKER=carried-in $WALL none sh -c 'echo ${SPIKE_MARKER:-unset}; env | wc -l')" | tr '\n' ' '; echo
echo "--clearenv:  $(SPIKE_MARKER=carried-in bwrap --unshare-user --unshare-pid --unshare-net --die-with-parent --new-session --clearenv \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --proc /proc --dev /dev --tmpfs /tmp \
  --setenv PATH /usr/bin:/bin sh -c 'echo ${SPIKE_MARKER:-unset}; env | wc -l')" | tr '\n' ' '; echo

echo "== 14 /proc inside"
$WALL none sh -c 'echo "processes visible: $(ls /proc | grep -c "^[0-9]")"; echo "pid 1 is: $(tr "\0" " " < /proc/1/cmdline | cut -c1-40)"'
echo "processes visible outside: $(ls /proc | grep -c '^[0-9]')"

echo "== 15 the compiled executable behind the wall, with a real service outside"
cp "$REPO/dist/vigivela" bin/vigivela
VIGIVELA_STATE_DIR=$P/vstate VIGIVELA_RUNTIME_DIR=$P/vrun bin/vigivela service run >"$P/service.out" 2>"$P/service.err" &
SERVICE=$!
while ! grep -q '"event":"ready"' "$P/service.out" 2>/dev/null; do sleep 0.05; done
echo "outside: $(VIGIVELA_STATE_DIR=$P/vstate VIGIVELA_RUNTIME_DIR=$P/vrun VIGIVELA_NO_AUTOSTART=1 bin/vigivela service status --json | tr -d ' \n' | cut -c1-60)"
echo "outside: token file $(stat -c '%a %s bytes' "$P/vstate/control-token")"
INSIDE="bwrap --unshare-user --unshare-pid --unshare-net --die-with-parent --new-session --clearenv \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --ro-bind /etc /etc \
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home --dir $HOME \
  --ro-bind $P/bin /opt/vigivela --bind $P/work $P/proj --chdir $P/proj \
  --setenv HOME $HOME --setenv PATH /opt/vigivela:/usr/bin:/bin \
  --setenv VIGIVELA_STATE_DIR $P/vstate --setenv VIGIVELA_RUNTIME_DIR $P/vrun"
echo "inside, no autostart: $($INSIDE --setenv VIGIVELA_NO_AUTOSTART 1 vigivela service status --json 2>&1 | tr -d ' \n' | cut -c1-70)"
echo "inside, token file:   $($INSIDE sh -c "cat $P/vstate/control-token 2>&1 | cut -c1-60")"
echo "inside, approve with autostart: $($INSIDE vigivela approve ord_x --at 1 --json 2>&1 | tr -d '\n' | cut -c1-150) (exit $?)"
echo "outside, the real service after that: $(sqlite3 "$P/vstate/vigivela.db" 'select count(*) from projects' 2>/dev/null || echo '(sqlite3 not installed)') projects; log lines mentioning a refusal: $(grep -c refused "$P/service.err")"
kill $SERVICE 2>/dev/null; wait $SERVICE 2>/dev/null
echo "service stopped: token file $( [ -e "$P/vstate/control-token" ] && echo present || echo removed)"

echo "== 16 what a copy of this repository costs (without .git and .worktrees)"
SRC=$REPO
FILES=$(cd "$SRC" && find . -path ./.git -prune -o -path ./.worktrees -prune -o -type f -print | wc -l)
SIZE=$(cd "$SRC" && du -sm --exclude=.git --exclude=.worktrees . | cut -f1)
echo "files: $FILES   size: ${SIZE} MiB   file system: $(df -T "$P" | awk 'NR==2 {print $2}')"
ms() { echo $(( ($(date +%s%N) - $1) / 1000000 )); }
T=$(date +%s%N); mkdir copy1 && (cd "$SRC" && tar -c --exclude=./.git --exclude=./.worktrees . ) | tar -x -C copy1; echo "plain copy: $(ms $T) ms"
T=$(date +%s%N); (cd copy1 && find . -type f -print0 | xargs -0 sha256sum > /dev/null); echo "digest of every file: $(ms $T) ms"
T=$(date +%s%N); cp -a --reflink=always copy1/package.json copy1/package.reflink 2>"$P/reflink.err" && echo "reflink: supported ($(ms $T) ms)" || echo "reflink: not supported here ($(cut -c1-80 "$P/reflink.err"))"
T=$(date +%s%N); cp -al copy1 copy2 && echo "hard-link copy: $(ms $T) ms (not usable as it is: a write through a link changes the original)"
T=$(date +%s%N); rm -rf copy1 copy2; echo "removal of both: $(ms $T) ms"

cd / && rm -rf "$P"
echo "left behind: $(pgrep -x sleep -a | grep -c 'sleep 30[45]') sleeping, $(ls -d /tmp/vgv-wall-spike.* 2>/dev/null | wc -l) spike directories"
