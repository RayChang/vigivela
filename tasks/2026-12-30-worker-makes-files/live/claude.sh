#!/bin/sh
# The program the service starts: the worker's parts are played from files; the evaluator, at the draft and at the
# judgment, and everything about the login go to the real Claude Code, with the arguments as they came.
here=$(cd "$(dirname "$0")" && pwd)
case "$*" in
  *'"agree"'* | *'"verdicts"'* | *'"commands"'*) part= ;;
  *'"done"'*) part=execute ;;
  *'"proposal"'*) part=intake ;;
  *) part= ;;
esac
if [ -z "$part" ] || [ ! -e "$here/$part.json" ]; then exec "$(cat "$here/real")" "$@"; fi
cat > /dev/null
[ "$part" = execute ] && cp "$here/file" server.mjs
cat "$here/$part.json"
