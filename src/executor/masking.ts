// What a program printed, as it may be repeated in a message or kept with an order: without a key or an address in it.
export const masked = (value: string): string =>
  value
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<address>')
    .replace(/\bBearer\s+\S+/g, 'Bearer <key>')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '<key>');
