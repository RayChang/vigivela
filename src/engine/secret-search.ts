// Looking for a secret in what is about to leave the machine: the lines an
// order adds, and the text of its request. Two things are looked for: the values
// of the keys this machine knows (key files, `.env`), and what has the shape of a
// key. A find names the place and what it looks like, never the value.
//
// It is a net and no proof: a secret in a form of its own passes it.

export interface Found {
  // Where it is; null in the text of the request.
  path: string | null;
  line: number | null;
  // What it is, for a person and for the agent: "a private key", "the value of DATABASE_PASSWORD in .env".
  what: string;
}

export interface KnownValue {
  value: string;
  // How a message calls it, without the value.
  called: string;
}

const mixed = (text: string): boolean => /[0-9]/.test(text) && /[A-Z]/.test(text) && /[a-z]/.test(text);

// The shape of a key, by who gives it out.
const SHAPES: { what: string; shape: RegExp; holds?: (found: RegExpExecArray) => boolean }[] = [
  { what: 'a private key', shape: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/ },
  { what: 'an access key of AWS', shape: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { what: 'a token of GitHub', shape: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/ },
  { what: 'a token of GitLab', shape: /\bgl(?:pat|dt|rt|cbt|ptt|oas)-[A-Za-z0-9_.-]{20,}/ },
  { what: 'a key of Anthropic', shape: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { what: 'a key of OpenAI', shape: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/, holds: (found) => mixed(found[0]) },
  { what: 'a key of Google', shape: /\bAIza[0-9A-Za-z_-]{35}/ },
  { what: 'a token of Slack', shape: /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/ },
  { what: 'a live key of Stripe', shape: /\b[rs]k_live_[A-Za-z0-9]{20,}/ },
  { what: 'a token of npm', shape: /\bnpm_[A-Za-z0-9]{36}\b/ },
  {
    what: 'an address with a password in it',
    shape: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"`]+:([^\s/@'"`]{6,})@([^\s/:'"`]+)/i,
    // An example, a place to be filled in, or a server that only this machine knows (a name without a dot) is none.
    holds: ([, password = '', host = '']) => !/^(?:localhost|127\.[\d.]+|0\.0\.0\.0|[a-z0-9_-]+)$|(?:^|\.)example\.|\.(?:invalid|local|test)$/i.test(host) && !/^[<$*{%]|pass|secret|example|x{4,}|\.\.\./i.test(password),
  },
];

// A line of `NAME=value`, as `.env` files have them.
export function envValues(text: string, file: string): KnownValue[] {
  return text.split(/\r?\n/).flatMap((raw) => {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*?)\s*$/.exec(raw);
    const name = match?.[1] ?? '';
    const written = match?.[2] ?? '';
    const quoted = /^(['"`])(.*)\1/.exec(written);
    const value = quoted ? (quoted[2] ?? '') : written.replace(/\s+#.*$/, '');
    return couldBeSecret(name, value) ? [{ value, called: `the value of ${name} in ${file}` }] : [];
  });
}

const NAMED_SECRET = /key|token|secret|pass|pwd|credential|private|auth|dsn|salt|cookie|session|webhook/i;
const PUBLIC = /^(?:NEXT_PUBLIC_|VITE_|REACT_APP_|EXPO_PUBLIC_|PUBLIC_|NUXT_PUBLIC_)/;

// `.env` files hold much that is none: an address, a port, a mode. A value counts where its name says so or where it looks made up at random.
function couldBeSecret(name: string, value: string): boolean {
  if (value.length < 12 || PUBLIC.test(name)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/:\/\/[^/@\s]*:[^/@\s]+@/.test(value) && !NAMED_SECRET.test(name)) return false;
  return NAMED_SECRET.test(name) || (/^[A-Za-z0-9+/=_.-]{20,}$/.test(value) && mixed(value));
}

// The secrets among the variables of an environment. A path is none, whatever its variable is called.
export function variableValues(env: NodeJS.ProcessEnv, where: string): KnownValue[] {
  return Object.entries(env).flatMap(([name, value]) => (value !== undefined && !value.startsWith('/') && couldBeSecret(name, value) ? [{ value, called: `the value of ${name} in ${where}` }] : []));
}

// The text without its secrets, each replaced by what it was: for the output of a command that could see them. A net like
// the search, so what is short or has a form of its own stays.
export function withoutSecrets(text: string, known: readonly KnownValue[]): string {
  let out = text.replace(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g, '[a private key]');
  // The longest first: a shorter one may be a part of it.
  for (const { value, called } of [...known].sort((a, b) => b.value.length - a.value.length)) out = out.replaceAll(value, `[${called}]`);
  for (const { what, shape, holds } of SHAPES) {
    out = out.replace(new RegExp(shape.source, `${shape.flags}g`), (...found: string[]) => (holds === undefined || holds(found as unknown as RegExpExecArray) ? `[${what}]` : found[0] as string));
  }
  return out;
}

function inLine(text: string, known: readonly KnownValue[]): string | null {
  for (const { value, called } of known) if (text.includes(value)) return called;
  for (const { what, shape, holds } of SHAPES) {
    const found = shape.exec(text);
    if (found && (holds === undefined || holds(found))) return `what looks like ${what}`;
  }
  return null;
}

export function searchText(text: string, known: readonly KnownValue[]): Found[] {
  const lines = text.split('\n');
  return lines.flatMap((line) => {
    const what = inLine(line, known);
    return what === null ? [] : [{ path: null, line: null, what }];
  });
}

// The added lines of a patch as `git diff --unified=0` gives it, each file and line named.
export function searchPatch(patch: string, known: readonly KnownValue[]): Found[] {
  const found: Found[] = [];
  let path = '';
  let line = 0;
  let inHead = true;
  for (const text of patch.split('\n')) {
    if (text.startsWith('diff --git ')) {
      inHead = true;
    } else if (inHead && text.startsWith('+++ ')) {
      path = text.slice(4).replace(/^"?b\//, '').replace(/["\t]+$/, '');
    } else if (text.startsWith('@@ ')) {
      inHead = false;
      line = Number(/\+(\d+)/.exec(text)?.[1] ?? '0');
    } else if (!inHead && text.startsWith('+')) {
      const what = inLine(text.slice(1), known);
      if (what !== null) found.push({ path, line, what });
      line += 1;
    }
  }
  return found;
}

// The finds as one sentence for a person or the agent; the first few of them.
export function foundWords(found: readonly Found[]): string {
  const each = [...new Set(found.map((f) => `${f.path === null ? 'the text of the request' : `${f.path}${f.line === null ? '' : ` line ${f.line}`}`} holds ${f.what}`))];
  return `${each.slice(0, 5).join('; ')}${each.length > 5 ? `; and ${each.length - 5} more` : ''}`;
}
