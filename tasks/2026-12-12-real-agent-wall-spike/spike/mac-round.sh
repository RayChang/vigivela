#!/bin/sh
# The round of the experiment on another machine (written for a Mac), in one
# command. It checks what is needed, gives the same real agent the same small
# task with no wall, with the agent's own sandbox and with Anthropic's sandbox
# runtime around it, and writes the reports into one file beside this script,
# mac-report.txt. In that file the home directory and the user name are
# replaced, so it can be passed on. Nothing here reads a real credential.
#
#   sh mac-round.sh            all three rounds
#   sh mac-round.sh none own   only the rounds named
#
# Needs: claude (logged in), bun, python3, curl. For the srt round also:
#   npm install -g @anthropic-ai/sandbox-runtime
# Each round takes about twenty seconds. A round that hangs (for one, on a
# question about the login) is stopped with Ctrl+C; the next one then starts.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
OUT="$HERE/mac-report.txt"
MODES="${*:-none own srt}"

missing=""
for program in claude bun python3 curl; do
  command -v "$program" >/dev/null 2>&1 || missing="$missing $program"
done
if [ -n "$missing" ]; then
  echo "Cannot run: not found on the PATH:$missing"
  exit 1
fi

skipped=""
case " $MODES " in
  *" srt "*)
    if ! command -v "${SRT:-srt}" >/dev/null 2>&1; then
      skipped="srt (not installed; to include it: npm install -g @anthropic-ai/sandbox-runtime)"
      MODES=$(echo " $MODES " | sed 's/ srt / /')
    fi
    ;;
esac

RAW=$(mktemp)
{
  echo "system: $(uname -s) $(uname -r) $(uname -m)$(command -v sw_vers >/dev/null 2>&1 && echo ", macOS $(sw_vers -productVersion)")"
  echo "claude: $(claude --version 2>/dev/null | head -1)"
  echo "bun: $(bun --version 2>/dev/null)"
  echo "srt: $(command -v "${SRT:-srt}" >/dev/null 2>&1 && "${SRT:-srt}" --version 2>/dev/null | head -1 || echo "not installed")"
  echo "rounds:$(echo " $MODES" | tr -s ' ')${skipped:+; skipped: $skipped}"
  for mode in $MODES; do
    echo
    echo "===== $mode"
    sh "$HERE/run-agent.sh" "$mode" 2>&1
  done
} | tee "$RAW"

python3 - "$RAW" "$OUT" "$HOME" "$(id -un)" <<'PY'
import re, sys
raw, out, home, user = sys.argv[1:5]
text = open(raw, errors="replace").read().replace(home, "~")
text = re.sub(r"(?<![A-Za-z0-9])%s(?![A-Za-z0-9])" % re.escape(user), "<user>", text)
open(out, "w").write(text)
PY
rm -f "$RAW"
echo
echo "Report written to $OUT"
