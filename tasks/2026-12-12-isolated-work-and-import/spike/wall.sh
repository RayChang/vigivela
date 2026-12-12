#!/bin/sh
# Spike only. usage: SPIKE_DIR=<dir> wall.sh <net: none|host> <cmd...>
# Runs a command behind a bubblewrap wall: the work copy ($SPIKE_DIR/work)
# appears at the project's path ($SPIKE_DIR/proj), and the rest of the home
# directory is an empty tmpfs.
: "${SPIKE_DIR:?set SPIKE_DIR}"
BUN_DIR=$(dirname "$(readlink -f "$(command -v bun)")")
NET=$1; shift
NETFLAG=""
[ "$NET" = none ] && NETFLAG="--unshare-net"
exec bwrap --unshare-user --unshare-pid --unshare-ipc --unshare-uts --unshare-cgroup-try $NETFLAG \
  --die-with-parent --new-session \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin \
  --ro-bind /etc /etc --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home \
  --dir "$HOME" --ro-bind "$BUN_DIR" "$BUN_DIR" \
  --bind "$SPIKE_DIR/work" "$SPIKE_DIR/proj" \
  --setenv HOME "$HOME" --setenv PATH "$BUN_DIR:/usr/bin:/bin" --chdir "$SPIKE_DIR/proj" \
  "$@"
