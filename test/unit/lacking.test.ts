// What the machine lacks for an end-to-end test, by what the test tools say of it (src/engine/lacking.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { lackingIn } from '../../src/engine/lacking.ts';

test('a browser, a port, Docker and a database are named by what the tools print, in whatever language the project is', () => {
  for (const [output, said] of [
    ["Error: browserType.launch: Executable doesn't exist at /home/x/.cache/ms-playwright/chromium-1208/chrome\n", /browser of Playwright is not installed.*playwright install/],
    ['The cypress npm package is installed, but the Cypress binary is missing.\n', /Cypress.*cypress install/],
    ['Error: http://localhost:4173 is already used, make sure that nothing is running on the port/url or set reuseExistingServer:true', /port 4173 is taken/],
    ['Error: listen EADDRINUSE: address already in use :::3000\n    at Server.setupListenHandle', /port 3000 is taken/],
    ['listen tcp 127.0.0.1:8080: bind: address already in use', /port 8080 is taken/],
    ["OSError: [Errno 98] Address already in use\nPort 5000 is in use by another program.", /port 5000 is taken/],
    ['Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?', /Docker does not answer/],
    ['Bind for 0.0.0.0:5432 failed: port is already allocated', /port 5432 is taken/],
    ['Error: connect ECONNREFUSED 127.0.0.1:5432', /database.*127\.0\.0\.1:5432/],
    ['dial tcp [::1]:3306: connect: connection refused', /database.*\[::1\]:3306/],
    ['psql: error: connection to server at "localhost" (127.0.0.1), port 5433 failed: Connection refused', /database.*port 5433/],
    ['\u001b[31mredis.exceptions.ConnectionError: Error 111 connecting to localhost:6379. Connection refused.\u001b[0m', /database.*localhost:6379/],
  ] as const) assert.match(lackingIn(output) ?? 'nothing', said, output);
  // A page that does not answer may be the work's own fault.
  for (const output of ['Error: connect ECONNREFUSED 127.0.0.1:3000', '1 failed\n  expected "saved" to be visible', 'Timed out waiting 60000ms from config.webServer.', '']) assert.equal(lackingIn(output), null, output);
});
