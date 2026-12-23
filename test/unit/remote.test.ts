// The remote repository of a project, on real repositories: which one it is and whose, pushing an order's branch to it,
// what a failure means for the owner, and seeing in its main line that the order was merged.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addressIn, asksAPerson, branchThere, fetchBranch, fetchMain, lookAtRemote, mainThere, mergedInto, parseRemoteUrl, problemOf, pushBranch, readByAnybody, tryPush, type Push, type Reach, type SshHost } from '../../src/engine/remote.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
import { bareRepository, gitAt, httpGit, withoutStoredLogins, type BareOptions, type HttpGit } from '../helpers/remote.ts';

const servers: HttpGit[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.stop();
  await cleanup();
});

const noAlias = (): Promise<SshHost | null> => Promise.resolve(null);
const ORDER = 'vigivela/ord_1';

interface Place {
  base: string;
  root: string;
  there: string;
  reach: Reach;
}

const save = (root: string, files: Record<string, string>, message: string): string => {
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  gitAt(root, 'add', '-A');
  gitAt(root, 'commit', '-q', '-m', message);
  return gitAt(root, 'rev-parse', 'HEAD');
};

// The owner's repository, pushed to a bare one, and the branch of an order with two commits on it.
async function place(options: BareOptions = {}): Promise<Place & { start: string; tip: string; push: Push }> {
  const base = await makeTempDir('vgv-remote-');
  const there = bareRepository(join(base, 'there/owner/app.git'), options);
  const root = join(base, 'here');
  mkdirSync(root);
  gitAt(root, 'init', '-q', '-b', 'main');
  gitAt(root, 'config', 'user.name', 'Owner');
  gitAt(root, 'config', 'user.email', 'owner@example.invalid');
  gitAt(root, 'config', 'commit.gpgSign', 'false');
  gitAt(root, 'remote', 'add', 'origin', there);
  const start = save(root, { 'a.txt': 'one\ntwo\nthree\nfour\nfive\nsix\n' }, 'first');
  gitAt(root, 'push', '-q', '-u', 'origin', 'main');
  gitAt(root, 'switch', '-q', '-c', ORDER);
  save(root, { 'a.txt': 'ONE\ntwo\nthree\nfour\nfive\nsix\n' }, 'Shout\n\nVigivela-Order: ord_1');
  const tip = save(root, { 'b.txt': 'b\n' }, 'Shout again\n\nVigivela-Order: ord_1');
  gitAt(root, 'switch', '-q', 'main');
  return { base, root, there, reach: { remote: { name: 'origin', path: 'owner/app', web: null }, token: null }, start, tip, push: { commit: tip, branch: ORDER } };
}

test('every form of address git takes gives the host and the repository', () => {
  const at = (url: string): unknown[] => {
    const { host, path, web, ssh } = parseRemoteUrl(url);
    return [host, path, web, ssh];
  };
  assert.deepEqual(at('https://github.com/owner/app.git'), ['github.com', 'owner/app', 'https://github.com', false]);
  assert.deepEqual(at('https://user:secret@GitLab.example.com:8443/group/sub/app/'), ['gitlab.example.com', 'group/sub/app', 'https://gitlab.example.com:8443', false]);
  assert.deepEqual(at('git@github.com:owner/app.git'), ['github.com', 'owner/app', 'https://github.com', true]);
  assert.deepEqual(at('ssh://git@ssh.github.com:443/owner/app.git'), ['ssh.github.com', 'owner/app', 'https://ssh.github.com', true]);
  assert.deepEqual(at('work:group/app'), ['work', 'group/app', 'https://work', true]);
  for (const local of ['/srv/git/app.git', '../app.git', 'file:///srv/git/app.git', './a:b']) assert.deepEqual(at(local), [null, null, null, false], local);
});

test('the remote is the one the main line follows, then origin, then the only one; its host says whose it is', async () => {
  const { root } = await place();
  const look = async (asked: string | null = null, ssh: () => Promise<SshHost | null> = noAlias): Promise<unknown> => {
    const found = await lookAtRemote(root, 'main', asked, ssh);
    return found.ok ? [found.remote.name, found.remote.service, found.remote.web] : found.reason;
  };
  assert.deepEqual(await look(), ['origin', null, null]);
  gitAt(root, 'remote', 'add', 'up', 'git@github.com:owner/app.git');
  assert.deepEqual(await look('up'), ['up', 'github', 'https://github.com']);
  assert.match((await look('elsewhere')) as string, /no remote named elsewhere/);
  gitAt(root, 'config', 'branch.main.remote', 'up');
  assert.deepEqual(await look(), ['up', 'github', 'https://github.com']);
  // What only the owner's ssh settings know, a second address of a service, and a name that proves nothing.
  gitAt(root, 'remote', 'set-url', 'up', 'work:group/app.git');
  assert.deepEqual(await look(null, () => Promise.resolve({ hostname: 'altssh.gitlab.com', agent: null })), ['up', 'gitlab', 'https://gitlab.com']);
  gitAt(root, 'remote', 'set-url', 'up', 'https://gitlab.example.com/group/app.git');
  assert.deepEqual(await look(), ['up', null, 'https://gitlab.example.com']);
  gitAt(root, 'config', '--unset', 'branch.main.remote');
  assert.deepEqual(await look(), ['origin', null, null]);
  gitAt(root, 'remote', 'rename', 'origin', 'one');
  assert.match((await look()) as string, /several remotes \(one, up\)/);
  gitAt(root, 'remote', 'remove', 'one');
  assert.deepEqual(await look(), ['up', null, 'https://gitlab.example.com']);
  gitAt(root, 'remote', 'remove', 'up');
  assert.match((await look()) as string, /no remote/);
});

test('a key held by a program that shows a window counts as one that asks a person', async () => {
  const agent = (at: string | null) => (): Promise<SshHost | null> => Promise.resolve({ hostname: 'github.com', agent: at });
  const url = 'git@github.com:owner/app.git';
  assert.equal(await asksAPerson(url, {}, agent('~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock')), true);
  assert.equal(await asksAPerson(url, { SSH_AUTH_SOCK: '/home/o/.1password/agent.sock' }, agent('SSH_AUTH_SOCK')), true);
  assert.equal(await asksAPerson(url, { SSH_AUTH_SOCK: '/tmp/ssh-1/agent.1' }, agent(null)), false);
  assert.equal(await asksAPerson('https://github.com/owner/app.git', { SSH_AUTH_SOCK: '/home/o/.1password/agent.sock' }, agent(null)), false);
});

test('only the branch of the order is pushed, with what the server is asked for, and the address it names is passed on', async () => {
  const p = await place({ says: 'View merge request for $branch: https://git.example.com/owner/app/-/merge_requests/7' });
  const main = gitAt(p.there, 'rev-parse', 'main');
  save(p.root, { 'mine.txt': 'not pushed\n' }, 'mine');
  gitAt(p.root, 'tag', '-a', '-m', 't', 'v1', p.tip);
  gitAt(p.root, 'config', 'push.followTags', 'true');
  assert.equal(await tryPush(p.root, p.reach, p.tip, ORDER), null);
  assert.deepEqual(await branchThere(p.root, p.reach, ORDER), { commit: null }, 'a trial sends nothing');
  assert.deepEqual(await pushBranch(p.root, p.reach, p.push, ['merge_request.create', 'merge_request.title=Shout']), { address: 'https://git.example.com/owner/app/-/merge_requests/7', optionsTaken: true });
  assert.deepEqual(await branchThere(p.root, p.reach, ORDER), { commit: p.tip });
  assert.equal(readFileSync(join(p.there, 'pushes'), 'utf8').split('\n').at(-2), `${ORDER}\tmerge_request.create\tmerge_request.title=Shout`);
  assert.equal(gitAt(p.there, 'for-each-ref', '--format=%(refname)'), `refs/heads/main\nrefs/heads/${ORDER}`);
  assert.equal(gitAt(p.there, 'rev-parse', 'main'), main);
  // The same again finds it there.
  assert.equal('kind' in (await pushBranch(p.root, p.reach, p.push, [])), false);
});

test('a server that takes no push options is pushed to without them', async () => {
  const p = await place({ takesOptions: false });
  assert.deepEqual(await pushBranch(p.root, p.reach, p.push, ['merge_request.create']), { address: null, optionsTaken: false });
  assert.deepEqual(await branchThere(p.root, p.reach, ORDER), { commit: p.tip });
});

test('a branch that somebody added to is not written over, and what they added can be brought here', async () => {
  const p = await place();
  await pushBranch(p.root, p.reach, p.push, []);
  const other = join(p.base, 'other');
  gitAt(p.base, 'clone', '-q', '-b', ORDER, p.there, other);
  gitAt(other, 'config', 'user.name', 'Other');
  gitAt(other, 'config', 'user.email', 'other@example.invalid');
  const theirs = save(other, { 'c.txt': 'c\n' }, 'theirs');
  gitAt(other, 'push', '-q');
  gitAt(p.root, 'switch', '-q', ORDER);
  save(p.root, { 'd.txt': 'd\n' }, 'the order goes on');
  const refused = await pushBranch(p.root, p.reach, p.push, []);
  assert.equal('kind' in refused && refused.kind, 'moved');
  assert.deepEqual(await branchThere(p.root, p.reach, ORDER), { commit: theirs });
  assert.deepEqual(await fetchBranch(p.root, p.reach, ORDER), { commit: theirs });
  assert.equal(gitAt(p.root, 'log', '-1', '--format=%s', theirs), 'theirs');
  assert.equal(gitAt(p.root, 'for-each-ref', '--format=%(objectname)', 'refs/vigivela'), theirs);
});

test('where git would ask for a password it is not asked: the owner is told; a token of the project goes to its own host only', async () => {
  const p = await place();
  const server = httpGit(join(p.base, 'there'), 'the-token');
  servers.push(server);
  gitAt(p.root, 'remote', 'set-url', 'origin', `${server.web}/owner/app.git`);
  withoutStoredLogins(p.root);
  // The owner's own login is wrong here, and must not be asked for beside the token.
  const without: Reach = { remote: { name: 'origin', path: 'owner/app', web: server.web }, token: null };
  const none = await pushBranch(p.root, without, p.push, []);
  assert.equal('kind' in none && none.kind, 'login', JSON.stringify(none));
  gitAt(p.root, 'config', '--add', 'credential.helper', '!f() { echo username=stored; echo password=wrong; }; f');
  const wrong = await fetchMain(p.root, without, 'main');
  assert.equal(wrong?.kind, 'login', JSON.stringify(wrong));
  server.seen.length = 0;
  const reach: Reach = { ...without, token: { value: 'the-token', service: 'github' } };
  assert.deepEqual(await pushBranch(p.root, reach, p.push, []), { address: null, optionsTaken: false });
  assert.equal(gitAt(p.there, 'rev-parse', ORDER), p.tip);
  assert.equal(await fetchMain(p.root, reach, 'main'), null);
  assert.deepEqual([...new Set(server.seen)], ['x-access-token:the-token']);
  assert.equal(readFileSync(join(p.root, '.git/config'), 'utf8').includes('the-token'), false);
  const plain = await pushBranch(p.root, { ...reach, remote: { ...reach.remote, web: 'http://git.example.com' } }, p.push, []);
  assert.match('detail' in plain ? plain.detail : '', /over https only/);
});

test('what a failure means for the owner is read from what git and the server said, without a password in it', () => {
  const kind = (stderr: string): string => problemOf({ code: 128, stdout: '', stderr }).kind;
  assert.equal(kind("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), 'login');
  assert.equal(kind('git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.'), 'login');
  assert.equal(kind('sign_and_send_pubkey: signing failed for ED25519 "key" from agent: agent refused operation\ngit@github.com: Permission denied (publickey).'), 'login');
  assert.equal(kind("fatal: unable to access 'https://github.com/o/a.git/': Could not resolve host: github.com"), 'unreachable');
  assert.equal(kind('ssh: connect to host github.com port 22: Connection timed out\nfatal: Could not read from remote repository.'), 'unreachable');
  assert.equal(kind('fatal: git push did not end: killed'), 'unreachable');
  assert.equal(kind(' ! [rejected]        a -> a (fetch first)\nerror: failed to push some refs'), 'moved');
  assert.equal(kind('remote: error: GH013: Repository rule violations found\n ! [remote rejected] a -> a (push declined due to repository rule violations)'), 'refused');
  assert.equal(problemOf({ code: 128, stdout: '', stderr: "fatal: Authentication failed for 'https://me:pass@git.example.com/a.git/'" }).detail, "Authentication failed for 'https://git.example.com/a.git/'");
  assert.equal(problemOf({ code: 128, stdout: '', stderr: "fatal: unable to access 'https://bob:s3cr@tpw/x@git.example.com/a.git/': Failed to connect" }).detail, "unable to access 'https://git.example.com/a.git/': Failed to connect");
  assert.equal(addressIn('remote: \nremote: Create a pull request for \'a\' on GitHub by visiting:        \nremote:      https://github.com/o/a/pull/new/a        \nremote: \n'), 'https://github.com/o/a/pull/new/a');
});

test('a merge there is seen in the main line, however it was made; what was changed in the same go is not', async () => {
  const p = await place();
  await pushBranch(p.root, p.reach, p.push, []);
  // The service, played by a clone of somebody who merges. Each case starts from the main line as it was.
  const at = join(p.base, 'merger');
  gitAt(p.base, 'clone', '-q', p.there, at);
  gitAt(at, 'config', 'user.name', 'Merger');
  gitAt(at, 'config', 'user.email', 'merger@example.invalid');
  const seen = async (merge: (at: string) => void, once = true, before: string | null = null): Promise<unknown> => {
    gitAt(at, 'reset', '-q', '--hard', p.start);
    save(at, { 'other.txt': 'other\n' }, 'moved on');
    merge(at);
    const commit = gitAt(at, 'rev-parse', 'HEAD');
    const known = before === null ? null : gitAt(at, 'rev-parse', before);
    save(at, { 'later.txt': 'later\n' }, 'and later');
    const merged = await mergedInto(at, 'main', { tip: p.tip, base: p.start, before: known, orderId: 'ord_1', once });
    return merged === null ? null : [merged.how, merged.commit === commit];
  };
  const there = `origin/${ORDER}`;
  assert.equal(await seen(() => {}), null);
  assert.deepEqual(await seen((at) => gitAt(at, 'merge', '-q', '--no-ff', '-m', 'Merge request', there)), ['merged', true]);
  assert.deepEqual(await seen((at) => gitAt(at, 'cherry-pick', `origin/main..${there}`)), ['rebased', true]);
  assert.deepEqual(await seen((at) => { gitAt(at, 'merge', '-q', '--squash', there); gitAt(at, 'commit', '-q', '-m', 'Squashed (#1)'); }), ['squashed', true]);
  const edited = (message: string) => (at: string): void => {
    gitAt(at, 'merge', '-q', '--squash', there);
    save(at, { 'b.txt': 'b, put right by hand\n' }, message);
  };
  assert.deepEqual(await seen(edited('Squashed (#1)\n\nVigivela-Order: ord_1')), ['named', true]);
  assert.equal(await seen(edited('Squashed (#1)')), null);
  // A commit that only speaks of the order, or names it and leaves a part of its change out, brings nothing in.
  assert.equal(await seen((at) => save(at, { 'notes.txt': 'n\n' }, 'We spoke of Vigivela-Order: ord_1 yesterday')), null);
  assert.equal(await seen((at) => save(at, { 'a.txt': 'x\n', 'b.txt': 'x\n' }, 'We spoke of Vigivela-Order: ord_1 yesterday')), null);
  assert.equal(await seen((at) => save(at, { 'b.txt': 'x\n' }, 'A part\n\nVigivela-Order: ord_1')), null);
  // The same change by somebody else, in the main line before the branch was sent, is no merge of it.
  for (const same of [(at: string) => gitAt(at, 'cherry-pick', `origin/main..${there}`), (at: string) => { gitAt(at, 'merge', '-q', '--squash', there); gitAt(at, 'commit', '-q', '-m', 'Mine'); }]) {
    assert.equal(await seen(same, true, 'HEAD'), null);
    assert.notEqual(await seen(same, true, p.start), null);
  }
  // Offered more than once, the name alone does not say which of them it was.
  assert.equal(await seen(edited('Squashed (#1)\n\nVigivela-Order: ord_1'), false), null);
  // Only the first of the two commits went in.
  assert.equal(await seen((at) => gitAt(at, 'cherry-pick', `${there}~1`)), null);
  // The same from the owner's project, once the main line was fetched.
  await seen((to) => gitAt(to, 'merge', '-q', '--no-ff', '-m', 'Merge request', there));
  gitAt(at, 'push', '-q', 'origin', 'main');
  assert.equal(await fetchMain(p.root, p.reach, 'main'), null);
  assert.equal((await mergedInto(p.root, mainThere(p.reach.remote, 'main'), { tip: p.tip, base: p.start, before: p.start, orderId: 'ord_1', once: true }))?.how, 'merged');
  assert.equal(await fetchMain(p.root, p.reach, 'nowhere').then((problem) => problem?.kind), 'refused');
});

test('whether anybody can read a repository is asked without a login, and an answer that says nothing is not known', async () => {
  const p = await place();
  const open = httpGit(join(p.base, 'there'), null);
  const closed = httpGit(join(p.base, 'there'), 'the-token');
  servers.push(open, closed);
  const at = (web: string | null, service: 'github' | 'other' = 'github', path = 'owner/app'): Promise<boolean | null> => readByAnybody({ web, path, service }, 10_000);
  assert.deepEqual(await Promise.all([at(open.web), at(open.web, 'other'), at(closed.web), at(closed.web, 'other')]), [true, true, false, false]);
  assert.deepEqual(await Promise.all([at(open.web, 'github', 'owner/none'), at('http://127.0.0.1:1'), at(null)]), [null, null, null]);
});
