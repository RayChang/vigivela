// What a program printed, as it may be repeated in a message or kept with an order: without a key or an address in it.
// An address is looked for once in each run of the characters its first part may have: the pattern takes the whole run,
// with the rest of an address where one follows. A pattern that asks for the "@" is tried again from every character of a
// run without one, which takes a time that grows with the square of its length, and the service does nothing else meanwhile.
export const masked = (value: string): string =>
  value
    .replace(/[A-Za-z0-9._%+-]+(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})?/g, (run: string, rest: string | undefined) => (rest === undefined ? run : '<address>'))
    .replace(/\bBearer\s+\S+/g, 'Bearer <key>')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '<key>');
