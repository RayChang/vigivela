// What a program printed, as it may be repeated in a message or kept with an order: without a key or an address in it.
// An address is looked for once in each run of the characters its first part may have: the pattern takes the whole run,
// with the rest of an address where one follows. A pattern that asks for the "@" is tried again from every character of a
// run without one, which takes a time that grows with the square of its length, and the service does nothing else meanwhile.
export const masked = (value: string): string =>
  value
    .replace(/[A-Za-z0-9._%+-]+(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})?/g, (run: string, rest: string | undefined) => (rest === undefined ? run : '<address>'))
    .replace(/\bBearer\s+\S+/g, 'Bearer <key>')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '<key>')
    // A signed token (a JWT) by its shape: parts with a dot between them, the first an object in base64. It is looked for
    // once in each run of its characters, as an address is.
    .replace(/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+/g, '<key>');

// A run of a key's characters as long as the providers' keys and tokens are.
const LONG_RUN = /[A-Za-z0-9_+-]{32,}={0,2}/g;
// Letters and digits side by side for longer than a word, a date or a part of a UUID has them: what is drawn at random.
const drawnAtRandom = (run: string): boolean => run.split(/[_+=-]/).some((part) => part.length > 12 && /[0-9]/.test(part) && /[A-Za-z]/.test(part));

// What a provider or its program said of a failure: it may repeat a key or a token that no word before it names, so a long
// run that looks drawn at random goes too. The id of a request stays, which a person needs to ask the provider about it.
// Not for other texts: there such a run may be the digest of a file or a name. A key shorter than such a run, or one made
// of letters alone, is not known for one.
export const maskedError = (value: string): string =>
  masked(value.replace(/\bbearer\s+\S+/gi, (said) => `${said.slice(0, 6)} <key>`)).replace(LONG_RUN, (run) => (run.startsWith('req_') || !drawnAtRandom(run) ? run : '<key>'));
