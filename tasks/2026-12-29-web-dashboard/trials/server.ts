import js from './web/app.js' with { type: 'file' };
import css from './web/app.css' with { type: 'file' };
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const key = 'k123';
const files: Record<string, [string, string]> = { '/app.js': [js as unknown as string, 'text/javascript'], '/app.css': [css as unknown as string, 'text/css'] };
const s = Bun.serve({ hostname: '127.0.0.1', port: Number(process.argv[2] ?? 0), fetch(req, srv) {
  const u = new URL(req.url); const host = `127.0.0.1:${srv.port}`;
  if (req.headers.get('host') !== host) return new Response('host', { status: 421 });
  const o = req.headers.get('origin'); if (o && o !== `http://${host}`) return new Response('origin', { status: 403 });
  if (u.searchParams.get('key') === key) return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': `vgv=${key}; HttpOnly; SameSite=Strict; Path=/` } });
  if (!(req.headers.get('cookie') ?? '').includes(`vgv=${key}`)) return new Response('Run "vigivela dashboard"', { status: 401 });
  const f = files[u.pathname];
  if (f) return new Response(Bun.file(f[0]), { headers: { 'content-type': f[1], 'content-security-policy': csp } });
  return new Response('<!doctype html><link rel=stylesheet href=/app.css><body class="bg-slate-950"><div id=root></div><script type=module src=/app.js></script>', { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp } });
} });
console.log(s.url.origin); setTimeout(() => process.exit(0), 30000);
