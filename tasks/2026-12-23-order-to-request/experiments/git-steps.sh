# The git steps of design.md, tried in throwaway repositories: sh git-steps.sh <empty dir>. Needs no network.
set -u
B=$(mktemp -d "$1/run-XXXX"); cd "$B"
G='git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c commit.gpgsign=false -c gc.auto=0'
say() { printf '\n== %s\n' "$*"; }
git init -q --bare remote.git -b main
git init -q -b main p; cd p; git config user.name T; git config user.email t@example.invalid
printf 'node_modules/\n.env\ndist/\n' > .gitignore; echo one > a.txt; echo x > b.txt; mkdir -p node_modules/m; echo dep > node_modules/m/i.js; echo KEY=1 > .env
git add -A; git commit -qm first; git remote add origin ../remote.git; git push -q origin main
mkdir -p .git/hooks; for h in pre-commit post-checkout pre-push post-merge; do printf '#!/bin/sh\necho "HOOK %s RAN" >> %s/hooks.log\n' $h "$B" > .git/hooks/$h; chmod +x .git/hooks/$h; done
echo "owner is editing" >> b.txt; echo new > untracked.txt
say "1 a tree for the order, from the main line; the owner has uncommitted changes"
$G worktree add -q -b vigivela/ord1 "$B/state/ord1/tree" origin/main; ls -A "$B/state/ord1/tree"; echo "b.txt there: $(cat "$B/state/ord1/tree/b.txt")"; echo ".git there is a: $(stat -c %F "$B/state/ord1/tree/.git")"
say "2 what git ignores in the project"; git ls-files --others --ignored --exclude-standard --directory
say "3 the service commits only the named paths"
cd "$B/state/ord1/tree"; echo two >> a.txt; echo stray > stray.txt; echo secret > .env
printf 'a.txt\0' | $G --literal-pathspecs add --pathspec-from-file=- --pathspec-file-nul; $G commit -q -m "order" ; git show --stat --format=%s HEAD | cat; git status --short
cd "$B/p"; echo "the owner's checkout: branch $(git branch --show-current), $(git status --short | tr '\n' ' ')"
say "4 push of the branch"; $G push -q origin "refs/heads/vigivela/ord1:refs/heads/vigivela/ord1"; git ls-remote origin | cut -c1-8,41-
say "5 taking it in while the owner has other uncommitted changes (main is checked out)"
$G merge -q --ff-only vigivela/ord1 && echo "taken in: $(git log --oneline -1); still editing: $(git status --short | tr '\n' ' ')"
say "6 taking it in where the owner's uncommitted change touches the same file"
$G worktree add -q -b vigivela/ord2 "$B/state/ord2/tree" main; (cd "$B/state/ord2/tree"; echo three >> a.txt; $G commit -qam o2); echo mine >> a.txt
$G merge -q --ff-only vigivela/ord2 2>&1 | head -3; echo "a.txt kept: $(tail -1 a.txt)"; $G checkout -q a.txt 2>/dev/null
say "7 the main line moved on meanwhile, no conflict: merged in the order's tree, then forward"
echo z > c.txt; git add c.txt; $G commit -qm "owner's own"; (cd "$B/state/ord2/tree"; $G merge -q --no-edit main && echo "merged in the order's tree"); $G merge -q --ff-only vigivela/ord2 && git log --oneline -4 | cat
say "8 a conflict: stays in the order's tree, undone, the owner's checkout untouched"
$G worktree add -q -b vigivela/ord3 "$B/state/ord3/tree" main; (cd "$B/state/ord3/tree"; sed -i '1s/.*/ORDER/' a.txt; $G commit -qam o3); sed -i '1s/.*/OWNER/' a.txt; $G commit -qam "owner changed the same line"
(cd "$B/state/ord3/tree"; $G merge -q --no-edit main 2>&1 | head -2; $G diff --name-only --diff-filter=U; $G merge --abort; echo "after: $(git status --short | wc -l) changes"); echo "owner: $(head -1 a.txt)"
say "9 removing a tree"; $G worktree remove --force "$B/state/ord1/tree"; git branch -D vigivela/ord1 -q; git worktree list | sed "s#$B##"
say "hooks that ran"; cat "$B/hooks.log" 2>/dev/null || echo none
