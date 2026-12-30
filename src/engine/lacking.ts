// What an end-to-end test lacked on this machine, by what the common tools print of it: the browser that a test tool
// fetches apart, a port that another program holds, Docker, a database that does not answer. None is a fault of the work
// under review, so no worker is sent back for it. The words come from a test that an agent may have written: they may
// only ever turn a failure into a question to the owner, and never into a pass.
const PORT = String.raw`(?:port |:)(\d{2,5})\b`;
const TAKEN = /EADDRINUSE|address already in use|port is already allocated|is already used, make sure that nothing is running|\bport \d+ is (?:already )?in use/i;
// The ports of the usual databases and queues. What listens on another may be the project's own server, which the work can
// have broken.
const STORES = '(?:1433|1521|3306|5432|5433|5672|6379|9042|9092|9200|11211|27017)';
const REFUSED = [
  new RegExp(`(?:ECONNREFUSED|dial tcp|connecting to|connect to)\\s+(\\S+:${STORES})\\b(?=[^\\n]*)`, 'i'),
  /connection to server at [^\n]*?(port \d+) failed: Connection refused/,
] as const;

const LACKS: readonly (readonly [RegExp, string])[] = [
  [/Executable doesn't exist at/, 'The browser of Playwright is not installed. To install it, in the project: npx playwright install'],
  [/Cypress binary is missing|No version of Cypress is installed in/, 'The program of Cypress is not installed. To install it, in the project: npx cypress install'],
  [/Cannot connect to the Docker daemon|docker daemon is not running|error during connect:[^\n]*docker/i, 'Docker does not answer. Start it.'],
];

// One or two sentences with what helps, or null where nothing of the kind is seen.
export function lackingIn(output: string): string | null {
  const text = Bun.stripANSI(output);
  const known = LACKS.find(([sign]) => sign.test(text));
  if (known !== undefined) return known[1];
  const at = TAKEN.exec(text);
  if (at !== null) {
    // The tools name it before or after, in the same line or the next.
    const from = text.lastIndexOf('\n', at.index) + 1;
    const beside = text.slice(from).split('\n').slice(0, 2).join('\n');
    const port = [...beside.matchAll(new RegExp(PORT, 'gi'))].map((m) => m[1]).find((p) => p !== undefined && Number(p) > 0);
    return `${port === undefined ? 'A port that the tests use is taken' : `The port ${port} is taken`} by another program on this machine. End that program, or give the tests a port of their own.`;
  }
  for (const refused of REFUSED) {
    const where = refused.exec(text)?.[1];
    if (where !== undefined && /connection refused|ECONNREFUSED/i.test(text)) return `A database or a service that the tests need does not answer (${where}). Start it, or have the command of the tests start it.`;
  }
  return null;
}
