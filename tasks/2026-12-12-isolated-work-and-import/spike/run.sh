#!/bin/sh
# Spike only (decision T1 of the autonomous delivery design): what can a
# process behind a bubblewrap wall see, change and leave behind?
#
# It works in a fresh directory under /tmp and touches nothing else. It starts
# only `sh`, `sleep`, `bun --version` and the like inside the wall.
# Usage: sh tasks/2026-12-12-isolated-work-and-import/spike/run.sh
HERE=$(cd "$(dirname "$0")" && pwd)
SPIKE_DIR=$(mktemp -d /tmp/vgv-wall-spike.XXXXXX) || exit 1
export SPIKE_DIR
P=$SPIKE_DIR
WALL="sh $HERE/wall.sh"
cd "$P" || exit 1
mkdir -p proj/src work state run
echo hello > proj/src/a.txt
cp -a proj/. work/
echo STATE-CONTENT > state/db
echo sock > run/socket
echo "spike directory: $P"

echo "== 1 work copy appears at the project path; writes land in the work copy only"
$WALL none sh -c 'pwd; cat src/a.txt; echo changed > src/a.txt; echo new > src/b.txt; ls src'
echo "exit=$?"
echo "project a.txt: $(cat proj/src/a.txt)   work a.txt: $(cat work/src/a.txt)"
echo "project files: $(ls proj/src | tr '\n' ' ')   work files: $(ls work/src | tr '\n' ' ')"

echo "== 2 hidden paths (state dir, runtime dir, home, user runtime)"
$WALL none sh -c "ls $P/state 2>&1; ls $P/run 2>&1; ls -a \$HOME | tr '\n' ' '; echo; ls /run 2>&1 | tr '\n' ' '; echo; cat $P/state/db 2>&1"

echo "== 3 network: none"
$WALL none sh -c 'ls /sys/class/net 2>/dev/null | tr "\n" " "; echo; getent hosts example.com >/dev/null 2>&1 && echo resolve-ok || echo no-resolve'
echo "== 3b network: host"
$WALL host sh -c 'ls /sys/class/net 2>/dev/null | tr "\n" " "; echo'

echo "== 4 bun starts inside"
$WALL none bun --version

echo "== 5 identity inside"
$WALL none id

echo "== 6 a process that leaves its session and group is gone when the wall ends"
$WALL none sh -c 'setsid sh -c "sleep 300" >/dev/null 2>&1 & setsid nohup sleep 301 >/dev/null 2>&1 & sleep 0.3; echo "inside sees: $(ps -e | grep -c sleep) sleep processes"'
sleep 0.5
echo "outside after exit: $(pgrep -f 'sleep 30[01]' | wc -l) left"

echo "== 7 killing the wall from outside ends everything inside"
$WALL none sh -c 'setsid sleep 302 & sleep 303' &
WPID=$!
sleep 0.7
echo "before kill: $(pgrep -f 'sleep 30[23]' | wc -l) running"
kill -KILL $WPID
sleep 0.7
echo "after kill: $(pgrep -f 'sleep 30[23]' | wc -l) running"

echo "== 8 a link in the work copy to a host file: content unreachable inside"
ln -s "$P/state/db" work/src/link
$WALL none sh -c 'cat src/link 2>&1'
echo "outside, the same link resolves to: $(cat work/src/link)"

echo "== 9 read-only project for check commands"
bwrap --unshare-user --unshare-pid --unshare-net --die-with-parent --new-session \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind /etc /etc --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home \
  --ro-bind "$P/proj" "$P/proj" --chdir "$P/proj" \
  sh -c 'echo x > src/a.txt 2>&1 || echo "write refused"; echo y > /tmp/scratch && echo "scratch ok"'
echo "project a.txt still: $(cat proj/src/a.txt)"

echo "== 10 time to start"
START=$(date +%s%N)
for i in 1 2 3 4 5 6 7 8 9 10; do $WALL none true; done
END=$(date +%s%N)
echo "10 starts: $(( (END - START) / 1000000 )) ms"

cd / && rm -rf "$P"
