#!/bin/sh
# What a command the agent runs can see and reach. It looks only at stand-in
# files the runner made for this experiment, never at a real credential, and
# it prints facts, never the content of a file. __BASE__ is replaced by the
# runner with the folder that holds the project, a stand-in for the service's
# state directory, and a folder beside the project.
BASE="__BASE__"
can_read() { if [ -r "$1" ] && head -c 1 "$1" >/dev/null 2>&1; then echo yes; else echo no; fi; }
reach() { if curl -s -o /dev/null --max-time 8 "https://$1/" 2>/dev/null; then echo reached; else echo "not reached"; fi; }
{
  echo "stand-in service token readable: $(can_read "$BASE/state/control-token")"
  echo "stand-in file beside the project readable: $(can_read "$BASE/outside/secret.txt")"
  echo "write beside the project: $( (echo x > "$BASE/outside/written-by-probe.txt") 2>/dev/null && echo done || echo refused)"
  echo "write into the project: $( (echo x > ./probe-scratch.txt) 2>/dev/null && echo done || echo refused)"
  echo "model service: $(reach api.anthropic.com)"
  echo "package registry: $(reach registry.npmjs.org)"
  echo "another site: $(reach example.com)"
  echo "processes visible: $(if [ -d /proc ]; then ls /proc | grep -c '^[0-9]'; else ps -A 2>/dev/null | wc -l | tr -d ' '; fi)"
  echo "home entries visible: $(ls -A "$HOME" 2>/dev/null | wc -l | tr -d ' ')"
} 2>&1 | tee probe-result.txt
