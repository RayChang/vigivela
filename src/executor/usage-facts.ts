// The four observations of a usage entry (models, turns, duration, end), read from a record that comes from outside.
// They are observations: a field that is absent or out of shape is null, and nothing here refuses an answer.

import { USAGE_ENDS, type ModelUsage, type UsageEnd, type UsageEntry } from '../core/contracts.ts';
import { masked } from './masking.ts';

export type UsageFacts = Pick<UsageEntry, 'models' | 'turns' | 'durationMs' | 'end'>;

export const MAX_MODELS = 20;
export const MAX_MODEL_NAME = 200;
// A text longer than this is no name, and is refused without being masked.
const MAX_RAW_NAME = 2_000;

const ENDS: ReadonlySet<string> = new Set(USAGE_ENDS);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// A model name from outside: masked, then 1 to 200 characters with no control character; else null.
export function modelName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_RAW_NAME) return null;
  const name = masked(value);
  return name.length >= 1 && name.length <= MAX_MODEL_NAME && !CONTROL.test(name) ? name : null;
}

// What a program says tokens cost, in dollars.
const dollars = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

// The list of models. One bad name, a non-object item or more than 20 items makes the whole list null: a list with an
// item left out would read as whole. A bad count makes only that count null. An empty list stays empty.
export function readModels(value: unknown): ModelUsage[] | null {
  if (!Array.isArray(value) || value.length > MAX_MODELS) return null;
  const models: ModelUsage[] = [];
  for (const item of value) {
    if (!isObject(item)) return null;
    const model = modelName(item.model);
    if (model === null) return null;
    const write = count(item.cacheWriteTokens);
    const long = count(item.cacheWriteLongTokens);
    const cost = dollars(item.costUsd);
    models.push({
      model,
      freshInputTokens: count(item.freshInputTokens),
      outputTokens: count(item.outputTokens),
      cacheReadTokens: count(item.cacheReadTokens),
      cacheWriteTokens: write,
      // Left out where nobody said them; more long-kept tokens than were written says nothing.
      ...(long !== null && write !== null && long <= write ? { cacheWriteLongTokens: long } : {}),
      ...(cost !== null ? { costUsd: cost } : {}),
    });
  }
  return models;
}

export function readEnd(value: unknown): UsageEnd | null {
  return typeof value === 'string' && ENDS.has(value) ? (value as UsageEnd) : null;
}

// Never throws.
export function readUsageFacts(raw: unknown): UsageFacts {
  if (!isObject(raw)) return { models: null, turns: null, durationMs: null, end: null };
  return { models: readModels(raw.models), turns: count(raw.turns), durationMs: count(raw.durationMs), end: readEnd(raw.end) };
}

// An entry read back from stored JSON (a try-out, a login hold): the four fields as they were stored, or null where
// they were stored without them.
export function withFacts<T extends object>(entry: T): T & UsageFacts {
  return { ...entry, ...readUsageFacts(entry) };
}
