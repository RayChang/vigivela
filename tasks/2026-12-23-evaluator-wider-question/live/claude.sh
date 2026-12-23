#!/bin/sh
# The program the service starts: the worker's parts are played from files, the evaluator's judging
# step and everything about the login go to the real Claude Code, with the arguments as they came.
here=$(cd "$(dirname "$0")" && pwd)
case "$*" in
  *'"verdicts"'* | *'"commands"'*) part= ;;
  *'"agree"'*) part=negotiate ;;
  *'"done"'*) part=execute ;;
  *'"proposal"'*) part=intake ;;
  *) part= ;;
esac
if [ -z "$part" ]; then exec "$(cat "$here/real")" "$@"; fi
id=$(sed -n 's/.*Ticket \([0-9][0-9]*\)\..*/\1/p' | head -1)
[ "$part" = execute ] && cp "$here/answers/$id/file" "$(cat "$here/answers/$id/path")"
cat "$here/answers/$id/$part.json"
