#!/usr/bin/env bash
# Does git alone show that a branch was merged at the service? Run in a throwaway directory:
#   bash merge-seen.sh "$(mktemp -d)"
# Three ways a service merges, and one a person changes on the way, each after the main line moved on.
set -u
cd "$1" || exit 1
export GIT_AUTHOR_NAME=o GIT_AUTHOR_EMAIL=o@example.com GIT_COMMITTER_NAME=o GIT_COMMITTER_EMAIL=o@example.com
git init -q --bare server.git -b main; git clone -q server.git own 2>/dev/null; cd own || exit 1
seq 1 40 >a.txt; echo x >b.txt; git add .; git commit -qm first; git push -q origin HEAD:main; git fetch -q origin

seen() { # branch, the commit the order started from
  local b="origin/$1" from="$2" want c
  git fetch -q origin
  git merge-base --is-ancestor "$b" origin/main && { echo "seen: the main line holds the branch"; return; }
  [ -z "$(git cherry origin/main "$b" | grep '^+')" ] && { echo "seen: each commit is there under another id"; return; }
  want=$(git diff "$from" "$b" | git patch-id --stable | cut -d' ' -f1)
  for c in $(git rev-list --no-merges "$from..origin/main"); do
    [ "$(git diff-tree -p "$c" | git patch-id --stable | cut -d' ' -f1)" = "$want" ] && { echo "seen: one commit holds the whole change"; return; }
  done
  echo "NOT SEEN"
}

line=3
for way in merge rebase squash squash-edited; do
  from=$(git rev-parse origin/main); b="vigivela/$way"
  git switch -q -c "$b" origin/main
  sed -i "${line}s/.*/changed by $way/" a.txt; git commit -qam "one $way"
  echo new >"$way.txt"; git add .; git commit -qm "two $way"; git push -q origin "$b"
  git switch -q -C m origin/main; echo "$way" >>b.txt; git commit -qam "somebody else, before $way"
  case $way in
    merge) git merge -q --no-ff -m merged "$b" ;;
    rebase) git cherry-pick "$from..$b" >/dev/null ;;
    squash) git merge -q --squash "$b" >/dev/null; git commit -qm squashed ;;
    squash-edited) git merge -q --squash "$b" >/dev/null; echo hand >>"$way.txt"; git add .; git commit -qm squashed ;;
  esac
  git push -q origin HEAD:main
  echo "$way: $(seen "$b" "$from")"
  line=$((line + 10))
done
