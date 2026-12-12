// A forwarder that stands outside the wall. It listens on a Unix socket, passes
// requests for /v1/... on to the model service, and adds the key itself. A
// process behind the wall reaches the socket and nothing else: it holds no key
// and has no network. Only the four headers named below are passed on, so a key
// or an authorization the caller sends goes no further.
//
//   FORWARD_KEY=<key> bun forwarder.ts <socket path>
const [socket] = process.argv.slice(2);
if (!socket) throw new Error('usage: forwarder.ts <socket path>');
const key = process.env.FORWARD_KEY ?? '';
const UPSTREAM = 'https://api.anthropic.com';
const PASSED = ['content-type', 'accept', 'anthropic-version', 'anthropic-beta'];

Bun.serve({
  unix: socket,
  async fetch(request) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/v1/')) return new Response('not forwarded\n', { status: 403 });
    const headers = new Headers();
    for (const name of PASSED) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set('x-api-key', key);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    const answer = await fetch(`${UPSTREAM}${url.pathname}${url.search}`, { method: request.method, headers, body });
    return new Response(answer.body, { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' } });
  },
});
console.log('ready');
