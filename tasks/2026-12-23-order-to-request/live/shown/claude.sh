#!/bin/sh
# The program the service starts. Everything goes to the real Claude Code with the arguments as they came. One thing is played:
# the first delivery of an order with planted/<ticket>/, which is work with a known fault. Its correction is real again.
here=$(cd "$(dirname "$0")" && pwd)
real=$(cat "$here/real")
case "$*" in
  *'"done"'*) ;;
  *) exec "$real" "$@" ;;
esac
asked="${TMPDIR:-/tmp}/asked.$$"
cat > "$asked"
id=$(sed -n 's/.*Ticket \([0-9][0-9]*\)\..*/\1/p' "$asked" | head -1)
plant="$here/planted/$id"
if [ -n "$id" ] && [ -d "$plant" ]; then
  path=$(cat "$plant/path")
  if ! cmp -s "$plant/file" "$path" && ! grep -q "$(cat "$plant/mark")" "$path"; then
    cp "$plant/file" "$path"
    cat "$here/done.json"
    exit 0
  fi
fi
exec "$real" "$@" < "$asked"
